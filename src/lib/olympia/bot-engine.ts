import type { OlympiaState, RoundId, RulesetId, O22Quarter } from "./types";
import { resolveEffectiveVeDichRules } from "./rulesets";
import { cleanVcnvWord, normalizeAnswer } from "./engine";

export type BotTierId = "tap_su" | "tuan" | "thang" | "quy" | "chung_ket_nam";

export type BotPlaystyleId =
  | "toc_do"
  | "cau_kho"
  | "truc_quan"
  | "but_pha"
  | "toan_dien";

export type BotSubjectDomain =
  | "toan_tin"
  | "ly_hoa"
  | "sinh_dia"
  | "van_su"
  | "anh_nghe_thuat"
  | "hieu_biet_chung";

export type BotMood = "calm" | "hyped" | "nervous" | "clutch";

export interface BotPlaystyleMeta {
  id: BotPlaystyleId;
  label: string;
  shortLabel: string;
  icon: string;
  badgeColor: string;
  description: string;
}

export const BOT_PLAYSTYLE_LIST: BotPlaystyleId[] = [
  "toc_do",
  "cau_kho",
  "truc_quan",
  "but_pha",
  "toan_dien",
];

export const BOT_PLAYSTYLE_META: Record<BotPlaystyleId, BotPlaystyleMeta> = {
  toc_do: {
    id: "toc_do",
    label: "Săn tốc độ",
    shortLabel: "Săn tốc độ",
    icon: "⚡",
    badgeColor: "text-amber-200 bg-amber-500/20 border-amber-400/40",
    description: "Phản xạ cực nhanh, mạnh ở câu ngắn và vòng Khởi Động / Tăng Tốc.",
  },
  cau_kho: {
    id: "cau_kho",
    label: "Bản lĩnh câu khó",
    shortLabel: "Câu khó",
    icon: "🧠",
    badgeColor: "text-cyan-200 bg-cyan-500/20 border-cyan-400/40",
    description: "Điềm tĩnh xử lý câu dài, định lượng/tính toán và gói Về Đích 30–40đ.",
  },
  truc_quan: {
    id: "truc_quan",
    label: "Nhạy hình & Dữ kiện",
    shortLabel: "Nhạy dữ kiện",
    icon: "👁️",
    badgeColor: "text-emerald-200 bg-emerald-500/20 border-emerald-400/40",
    description: "Sắc bén với mảnh ghép VCNV, câu hỏi hình ảnh và video Tăng Tốc.",
  },
  but_pha: {
    id: "but_pha",
    label: "Bứt phá liều lĩnh",
    shortLabel: "Bứt phá",
    icon: "🔥",
    badgeColor: "text-rose-200 bg-rose-500/20 border-rose-400/40",
    description: "Hưng phấn khi rượt đuổi, dám đặt Ngôi sao hy vọng và cướp điểm kịch tính.",
  },
  toan_dien: {
    id: "toan_dien",
    label: "Toàn diện cân bằng",
    shortLabel: "Toàn diện",
    icon: "⚖️",
    badgeColor: "text-violet-200 bg-violet-500/20 border-violet-400/40",
    description: "Ổn định đồng đều mọi dạng câu hỏi và giữ nhịp điểm chắc chắn.",
  },
};

export interface OlympiaBotProfile {
  seatId: number;
  enabled: boolean;
  tier: BotTierId;
  /** Primary playstyle replacing fixed 6-domain strengths/weaknesses */
  playstyle: BotPlaystyleId;
  /** 0..100 baseline knowledge accuracy */
  knowledge: number;
  /** 0..100 reaction & typing speed */
  speed: number;
  /** 0..100 boldness (early CNV bell, steals, 80/30 packages, Hope Star) */
  boldness: number;
  /** 0..100 stage composure (resistance to NSHV/CHP/streak pressure) */
  composure: number;
  /** Optional legacy fields retained solely for migrating persisted localStorage configs */
  strongDomains?: BotSubjectDomain[];
  weakDomain?: BotSubjectDomain | null;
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
  playstyle: BotPlaystyleId;
}> = [
  { tier: "tuan", playstyle: "toc_do" },
  { tier: "thang", playstyle: "cau_kho" },
  { tier: "quy", playstyle: "truc_quan" },
  { tier: "chung_ket_nam", playstyle: "but_pha" },
  { tier: "tap_su", playstyle: "toan_dien" },
  { tier: "tuan", playstyle: "truc_quan" },
  { tier: "thang", playstyle: "but_pha" },
  { tier: "quy", playstyle: "cau_kho" },
];

export function createBotProfile(
  seatId: number,
  tier?: BotTierId,
  enabled = false,
  playstyle?: BotPlaystyleId
): OlympiaBotProfile {
  const arch = DEFAULT_SEAT_ARCHETYPES[seatId % DEFAULT_SEAT_ARCHETYPES.length];
  const resolvedTier = tier ?? arch.tier;
  const preset = BOT_TIER_PRESETS[resolvedTier];
  return {
    seatId,
    enabled,
    tier: resolvedTier,
    playstyle: playstyle ?? arch.playstyle,
    knowledge: preset.knowledge,
    speed: preset.speed,
    boldness: preset.boldness,
    composure: preset.composure,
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
    /\b(quan ly|quan tri|lanh dao|nha quan ly|nhan vien|nhan su|doanh nghiep|kinh te|marketing|thi truong|tai chinh|ke toan|ngan sach|chien luoc kinh doanh|khach hang|tam ly hoc|phap luat|hien phap|luat dan su|tri tue nhan tao)\b/.test(
      raw
    )
  ) {
    return "hieu_biet_chung";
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
 * If the question text strongly signals management/economics/general or a clear domain,
 * guards against mis-tagged `subject` metadata (e.g. a management question tagged 'Sử').
 */
export function classifyQuestionDomain(
  subject?: string | null,
  questionText?: string | null
): BotSubjectDomain {
  const cleanQ = stripAccentsLower(questionText ?? "");
  // Strong management/economics/business content always overrides stale/wrong 'Sử'/'Văn' tags
  if (
    /\b(quan ly|quan tri|lanh dao|nha quan ly|nhan vien|nhan su|doanh nghiep|kinh te|marketing|thi truong|tai chinh|ke toan|ngan sach|khach hang)\b/.test(
      cleanQ
    )
  ) {
    return "hieu_biet_chung";
  }
  const fromSubject = matchDomainFromText(stripAccentsLower(subject ?? ""));
  if (fromSubject) return fromSubject;
  const fromText = matchDomainFromText(cleanQ);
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
    accuracyDelta = +0.06;
    delayMultiplier = 0.87;
  } else if (mood === "nervous") {
    // Low composure feels heavy accuracy & speed penalty; high composure absorbs stage pressure
    const streakDrag = prev.streak <= -2 ? Math.min(0.08, Math.abs(prev.streak + 1) * 0.025) : 0;
    const penalty = (0.07 + effectiveNerves * 0.16 + streakDrag) * (1 - composureNorm * 0.55);
    accuracyDelta = -clamp(penalty, 0.04, 0.22);
    delayMultiplier = 1.09 + effectiveNerves * 0.28;
  } else if (mood === "clutch") {
    accuracyDelta = +0.05 * composureNorm;
    delayMultiplier = 0.89;
  } else if (scoreGap >= 60 && ctx.round === "veDich") {
    // Trailing urgency gently erodes calm precision if composure isn't elite
    accuracyDelta = -clamp((1 - composureNorm) * 0.06, 0, 0.05);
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

export type QuestionDifficultyTier = "trivial" | "easy" | "medium" | "hard" | "extreme";

export interface QuestionDifficultyEstimate {
  tier: QuestionDifficultyTier;
  /** Accuracy modifier applied on top of Bot knowledge */
  accuracyDelta: number;
  /** Minimum accuracy floor for trivial questions (so almost every Bot gets '15+25' or '11 cầu thủ' right!) */
  minAccuracyFloor: number;
  /** Reaction/typing speed multiplier (< 1 = faster on easy Qs, > 1 = slower on hard Qs) */
  speedMultiplier: number;
  /** Extra blank/guess probability on hard/extreme questions */
  blankChanceDelta: number;
}

/**
 * Automatically inspects a question's text, answer shape, round context, point value,
 * and media type (0ms, deterministic) to classify its difficulty into 5 tiers:
 * - `trivial`: basic arithmetic/ratios/elementary facts -> ~92-99% accuracy & 0.65x faster
 * - `easy`: short direct 1-fact recall / 10đ / TT Q1 -> +14% & 0.82x faster
 * - `medium`: standard Olympia question -> 0% & 1.0x
 * - `hard`: multi-clause/academic/30đ/TT Q3 -> -16% & 1.22x slower
 * - `extreme`: dense multi-condition/40đ/TT Q4 video -> -28% & 1.36x slower + higher blank/miss rate
 */
export function estimateQuestionDifficulty(opts: {
  questionText?: string | null;
  correctAnswer?: string | null;
  round?: OlympiaState["currentRound"];
  points?: number;
  qIdx?: number;
  hasVideo?: boolean;
}): QuestionDifficultyEstimate {
  const qRaw = String(opts.questionText ?? "").trim();
  const aRaw = String(opts.correctAnswer ?? "").trim();
  const qNorm = stripAccentsLower(qRaw);
  const qLen = qRaw.length;
  const aWords = aRaw.split(/\s+/).filter(Boolean).length;

  // Score starts at 0 (medium). Negative = easier, positive = harder.
  let score = 0;

  // 1. Trivial elementary math / ratios / universal school facts
  const isSimpleArithmetic =
    /\b\d{1,3}\s*[+\-x*÷:]\s*\d{1,3}\b/.test(qRaw) && qLen < 95;
  const isElementaryFact =
    /\b(so nguyen to chan duy nhat|tong ba goc|thu do cua viet nam|bao nhieu cau thu|past tense|ky hieu hoa hoc cua nuoc|cong thuc hoa hoc cua nuoc|mat troi moc|bao nhieu ngay|bao nhieu thang|bao nhieu phut|bao nhieu giay|nhiet do soi cua nuoc|mau co viet nam|hinh vuong co may canh|tam giac co may canh|ti le phan tram|tong ti le)\b/.test(
      qNorm
    );
  if (isSimpleArithmetic || isElementaryFact) {
    score -= 3.2;
  }

  // 2. Question length & clause complexity
  if (qLen > 0 && qLen <= 52 && aWords <= 2) score -= 1.4;
  else if (qLen > 0 && qLen <= 80 && aWords <= 3) score -= 0.5;
  else if (qLen >= 195) score += 2.1;
  else if (qLen >= 135) score += 1.2;

  // 3. Academic / dense multi-step / cipher-puzzle indicators
  if (
    /\b(phuong trinh|tich phan|dao ham|xac suat|nhiet dong luc|dinh luat|hiep dinh|chien luoc|hoc thuyet|mo hinh|co che|phan tich|suy luan|quy luat|so sanh|dong thoi|ket hop|mat ma|caesar|dich chuyen|dao nguoc|a1z26|ma tran|sap xep|loc the|hoi quy|r-squared|r binh phuong)\b/.test(
      qNorm
    )
  ) {
    score += 1.25;
  }
  if (aWords >= 5) score += 0.8;

  // 4. Round & point-value signals
  if (opts.round === "veDich" && typeof opts.points === "number") {
    if (opts.points <= 10) score -= 0.8;
    else if (opts.points === 30) score += 1.5;
    else if (opts.points >= 40) score += 2.4;
  }
  if (opts.round === "tangToc") {
    if (opts.qIdx === 0) score -= 0.7;
    else if (opts.qIdx === 2) score += 1.35;
    else if (opts.qIdx === 3 || opts.hasVideo) score += 2.65;
  }
  if (opts.round === "cauHoiPhu") {
    score += 0.9;
  }

  if (score <= -2.2) {
    return {
      tier: "trivial",
      accuracyDelta: 0.36,
      minAccuracyFloor: 0.99,
      speedMultiplier: 0.56,
      blankChanceDelta: -0.45,
    };
  }
  if (score <= -0.8) {
    return {
      tier: "easy",
      accuracyDelta: 0.22,
      minAccuracyFloor: 0.92,
      speedMultiplier: 0.74,
      blankChanceDelta: -0.28,
    };
  }
  if (score >= 2.5) {
    return {
      tier: "extreme",
      accuracyDelta: -0.28,
      minAccuracyFloor: 0.05,
      speedMultiplier: 1.48,
      blankChanceDelta: 0.24,
    };
  }
  if (score >= 1.2) {
    return {
      tier: "hard",
      accuracyDelta: -0.16,
      minAccuracyFloor: 0.05,
      speedMultiplier: 1.30,
      blankChanceDelta: 0.14,
    };
  }
  return {
    tier: "medium",
    accuracyDelta: 0,
    minAccuracyFloor: 0.05,
    speedMultiplier: 1.0,
    blankChanceDelta: 0,
  };
}

export interface QuestionTraits {
  isCalculation: boolean;
  isShortRecall: boolean;
  isDeepComplex: boolean;
  isVisual: boolean;
  round?: OlympiaState["currentRound"];
  points?: number;
}

/**
 * Extracts 100% objective structural traits of a question without guessing fragile school subjects.
 */
export function extractQuestionTraits(opts: {
  questionText?: string | null;
  correctAnswer?: string | null;
  round?: OlympiaState["currentRound"];
  points?: number;
  hasVisual?: boolean;
  hasVideo?: boolean;
}): QuestionTraits {
  const qRaw = String(opts.questionText ?? "").trim();
  const aRaw = String(opts.correctAnswer ?? "").trim();
  const qNorm = stripAccentsLower(qRaw);
  const qLen = qRaw.length;
  const aCleanLen = aRaw.replace(/\s+/g, "").length;
  const aWords = aRaw.split(/\s+/).filter(Boolean).length;

  const hasArithmeticExpr =
    /\b\d{1,4}(?:[.,]\d+)?\s*(?:[+\-*÷:=]|%)/.test(qRaw) &&
    !/\b(?:19|20)\d{2}\b/.test(qRaw.replace(/%/g, ""));
  const hasQuantKeyword =
    /\b(tinh|bao nhieu|gia tri|ty le|ti le|phan tram|giai phuong trinh|nghiem cua phuong trinh|tich phan|dao ham|xac suat|dien tich|chu vi|the tich|van toc|gia toc|nhiet luong|khoi luong|so mol|nong do|hieu dien the|cong suat|chieu cao|chieu dai|tong so|hieu so|tich so|trung binh cong)\b/.test(
      qNorm
    );
  const hasPersonOrNameQuery =
    /\b(mang ten|nha toan hoc|nha vat ly|nha hoa hoc|nha khoa hoc|ai la|tac gia)\b/.test(qNorm);
  const hasUnitOrNumericAns =
    /^-?\d+(?:[.,]\d+)?\s*(?:%|mol|g|kg|km|m|cm|mm|s|phut|gio|do|w|v|a|j|n|pa|hz)?$/i.test(aRaw) &&
    !/^(?:1[0-9]{3}|20[0-3][0-9])$/.test(aRaw);

  const isCalculation = Boolean(
    hasArithmeticExpr || hasUnitOrNumericAns || (hasQuantKeyword && !hasPersonOrNameQuery)
  );
  const isShortRecall = qLen > 0 && qLen <= 75 && aCleanLen > 0 && aCleanLen <= 10 && !isCalculation;
  const isDeepComplex = qLen >= 135 || (opts.points ?? 0) >= 30 || aWords >= 4;
  const isVisual = Boolean(opts.hasVisual || opts.hasVideo || opts.round === "vcnv");

  return {
    isCalculation,
    isShortRecall,
    isDeepComplex,
    isVisual,
    round: opts.round,
    points: opts.points,
  };
}

export interface AccuracyInput {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  domain?: BotSubjectDomain;
  /** Optional objective traits replacing legacy fixed-domain bonuses */
  traits?: QuestionTraits;
  /** Optional question difficulty modifier (-0.3 .. +0.3) */
  difficultyDelta?: number;
  /** Optional full difficulty estimate (auto-detected from question & round) */
  difficulty?: QuestionDifficultyEstimate;
  /** Optional question & answer context to evaluate cognitive tunnel-vision / anchoring traps */
  questionText?: string;
  correctAnswer?: string;
  /** Answer(s) already heard/ruled out from an opponent (anchoring interference when nervous/rushed) */
  heardWrongAnswers?: string[];
  isStealAttempt?: boolean;
}

const MENTAL_RUT_PAIRS: Array<[string, string]> = [
  ["maximax", "Maximin"],
  ["maximin", "Maximax"],
  ["quang hợp", "Hô hấp tế bào"],
  ["hô hấp", "Quang hợp"],
  ["nguyên phân", "Giảm phân"],
  ["giảm phân", "Nguyên phân"],
  ["đại dương xanh", "Chiến lược đại dương đỏ"],
  ["trần hưng đạo", "Lý Thường Kiệt"],
  ["lý thường kiệt", "Trần Hưng Đạo"],
  ["nguyễn du", "Nguyễn Trãi"],
  ["nguyễn trãi", "Nguyễn Du"],
  ["sông hồng", "Sông Đà"],
  ["nhà lý", "Nhà Trần"],
  ["nhà trần", "Nhà Lê sơ"],
  ["định luật newton ii", "Định luật Newton I"],
  ["định luật newton i", "Định luật Newton III"],
  ["tế bào nhân thực", "Tế bào nhân sơ"],
  ["lạm phát", "Giảm phát"],
];

/**
 * Detects whether a question contains classic cognitive tunnel-vision traps
 * (inverse negation like "không phải / ngoại trừ", comparison flips, or paired confusables)
 * where hasty or anxious contestants slip into habitual textbook ruts.
 */
export function detectTunnelVisionTrap(questionText?: string, correctAnswer?: string): boolean {
  const qNorm = stripAccentsLower(questionText ?? "");
  const aNorm = normalizeAnswer(correctAnswer ?? "");
  if (
    /\b(khong phai|ngoai tru|tru|it nhat|be nhat|nho nhat|ngan nhat|nguoc lai|giam dan|lon den nho|dau tien khong|sai khi noi)\b/.test(
      qNorm
    )
  ) {
    return true;
  }
  if (aNorm && MENTAL_RUT_PAIRS.some(([a]) => aNorm === normalizeAnswer(a))) {
    return true;
  }
  return false;
}

export interface LookaheadStandingsEntry {
  seatId: number;
  score: number;
  knowledge?: number;
  /** Remaining Về Đích questions not yet played by this contestant (0 if already finished Về Đích) */
  remainingVeDichQuestions?: number;
  hopeStarUsed?: boolean;
  finishedVeDich?: boolean;
}

export interface MatchLookaheadContext {
  round?: RoundId | null;
  seatId?: number;
  seatScore: number;
  leaderScore: number;
  standings?: LookaheadStandingsEntry[];
  rulesetId?: RulesetId;
  o22Quarter?: O22Quarter;
  /** Number of full turns remaining in Về Đích after the acting contestant */
  remainingTurnsAfterMe?: number;
  /** Remaining questions in my own Về Đích package if currently on stage */
  remainingOwnVeDichQuestions?: number;
  /** Remaining shared questions left in Khởi Động O23-O27 */
  remainingSharedQuestions?: number;
  /** VCNV tactical ladder metadata */
  vcnvCurrentCnvPoints?: number;
  vcnvNextCnvPoints?: number;
  vcnvRemainingRows?: number;
}

export interface MatchLookaheadAssessment {
  /** 0.28..1.0: higher-tier / composed Bots forecast further ahead accurately */
  strategicDepth: number;
  /** Maximum plausible score of rivals who STILL have unplayed Về Đích / later-round upside */
  maxThreatBehindScore: number;
  /** Projected target needed to hold 1st or catch leader after rivals finish */
  projectedRequiredToLead: number;
  /** Projected target needed to secure Top 2 podium */
  projectedRequiredToPodium2: number;
  /** True ONLY when my current score stays ahead of realistic unplayed threats behind */
  canCoastSafely: boolean;
  /** True when the Bot still has its own full Về Đích package ahead (or active questions) */
  selfStillHasVeDichTurn: boolean;
  /** Fixed leader ceiling gap when rivals ahead have finished Về Đích (null if rivals still have turns) */
  fixedLeaderGap: number | null;
}

/**
 * Forward-looking strategic forecast: looks past raw point differential right now to
 * weigh unplayed opponent Về Đích turns, NSHV upside, remaining rounds, and Bot tier foresight.
 */
export function evaluateMatchLookahead(
  profile: OlympiaBotProfile,
  ctx?: MatchLookaheadContext
): MatchLookaheadAssessment {
  const knowledgeNorm = clamp(profile.knowledge / 100, 0, 1);
  const composureNorm = clamp(profile.composure / 100, 0, 1);
  const strategicDepth = clamp(0.24 + knowledgeNorm * 0.46 + composureNorm * 0.30, 0.25, 1.0);

  if (!ctx || !ctx.standings || ctx.standings.length === 0) {
    const gap = Math.max(0, (ctx?.leaderScore ?? 0) - (ctx?.seatScore ?? 0));
    return {
      strategicDepth,
      maxThreatBehindScore: ctx?.leaderScore ?? ctx?.seatScore ?? 0,
      projectedRequiredToLead: ctx?.leaderScore ?? ctx?.seatScore ?? 0,
      projectedRequiredToPodium2: ctx?.leaderScore ?? ctx?.seatScore ?? 0,
      canCoastSafely: false,
      selfStillHasVeDichTurn: ctx?.round !== "veDich" || (ctx?.remainingTurnsAfterMe ?? 1) > 0,
      fixedLeaderGap: gap > 0 ? gap : null,
    };
  }

  const rs = resolveEffectiveVeDichRules(ctx.rulesetId ?? "O26", ctx.o22Quarter ?? 1);
  const maxQ = Math.max(...rs.pointOptions, 30);
  const qsPerSeat = rs.questionsPerSeat;
  const typicalHighPkg =
    rs.selectionMode === "presetPackages" && rs.presetPackages
      ? (() => {
          const keys = Object.keys(rs.presetPackages).sort((a, b) => Number(a) - Number(b));
          return Number(keys[keys.length - 1] || 80);
        })()
      : maxQ * qsPerSeat;
  const roundTailBonus =
    ctx.round === "khoiDong"
      ? 140
      : ctx.round === "vcnv"
      ? 100
      : ctx.round === "tangToc"
      ? typicalHighPkg
      : 0;

  let maxThreatBehindScore = ctx.seatScore;
  const projectedFinalScores: number[] = [];
  let leaderHasTurnsLeft = false;

  for (const entry of ctx.standings) {
    if (ctx.seatId !== undefined && entry.seatId === ctx.seatId) continue;
    const oppKnow = clamp((entry.knowledge ?? 65) / 100, 0.35, 0.95);
    const remVdQs = entry.finishedVeDich ? 0 : (entry.remainingVeDichQuestions ?? qsPerSeat);
    const starBonus = entry.finishedVeDich || entry.hopeStarUsed ? 0 : maxQ;
    // Smart Bots estimate rival's realistic ceiling scaled by opponent knowledge + unplayed turns
    const vdUpside = remVdQs > 0 ? Math.round((remVdQs * maxQ + starBonus) * (0.62 + oppKnow * 0.38)) : 0;
    const projectedOpp = entry.score + Math.round((vdUpside + roundTailBonus * 0.72) * strategicDepth);
    projectedFinalScores.push(projectedOpp);
    if (projectedOpp > maxThreatBehindScore) {
      maxThreatBehindScore = projectedOpp;
    }
    if (entry.score >= ctx.leaderScore && (!entry.finishedVeDich || remVdQs > 0 || ctx.round !== "veDich")) {
      leaderHasTurnsLeft = true;
    }
  }

  projectedFinalScores.sort((a, b) => b - a);
  const projectedRequiredToLead = projectedFinalScores[0] ?? ctx.leaderScore;
  const projectedRequiredToPodium2 = projectedFinalScores[1] ?? projectedRequiredToLead;

  const selfEntry =
    ctx.seatId !== undefined ? ctx.standings.find((e) => e.seatId === ctx.seatId) : undefined;
  const selfRemainingQs =
    ctx.remainingOwnVeDichQuestions ??
    selfEntry?.remainingVeDichQuestions ??
    (selfEntry?.finishedVeDich ? 0 : qsPerSeat);
  const selfStillHasVeDichTurn =
    ctx.round !== "veDich" || (!selfEntry?.finishedVeDich && selfRemainingQs > 0);

  // Can ONLY coast safely when no rival has realistic remaining round/Về Đích upside to pass us
  const margin = ctx.seatScore - maxThreatBehindScore;
  const canCoastSafely =
    ctx.round === "cauHoiPhu"
      ? false
      : ctx.round === "veDich"
      ? ctx.seatScore >= ctx.leaderScore && margin >= (strategicDepth >= 0.7 ? 20 : 35)
      : false;

  const fixedLeaderGap =
    ctx.round === "veDich" && !leaderHasTurnsLeft && ctx.leaderScore > ctx.seatScore
      ? ctx.leaderScore - ctx.seatScore
      : null;

  return {
    strategicDepth,
    maxThreatBehindScore,
    projectedRequiredToLead,
    projectedRequiredToPodium2,
    canCoastSafely,
    selfStillHasVeDichTurn,
    fixedLeaderGap,
  };
}

/**
 * Computes final probability (0.05..0.99) that the Bot knows the correct answer.
 * Models Bot Playstyle x QuestionTraits, stage psychology, cognitive tunnel-vision traps,
 * and automatic question difficulty — never pure static knowledge alone.
 */
export function computeCorrectProbability({
  profile,
  mentalEval,
  traits,
  difficultyDelta = 0,
  difficulty,
  questionText,
  correctAnswer,
  heardWrongAnswers,
  isStealAttempt,
}: AccuracyInput): number {
  let p = clamp(profile.knowledge / 100, 0.05, 0.98);

  const style: BotPlaystyleId = profile.playstyle ?? "toan_dien";
  const round = traits?.round;
  const isHard = difficulty?.tier === "hard" || difficulty?.tier === "extreme" || traits?.isDeepComplex;
  const isEasyOrShort = difficulty?.tier === "trivial" || difficulty?.tier === "easy" || traits?.isShortRecall;

  if (style === "toc_do") {
    if (isEasyOrShort || round === "khoiDong") p += 0.11;
    if (isHard) p -= 0.04;
  } else if (style === "cau_kho") {
    if (isHard || traits?.isCalculation || (traits?.points ?? 0) >= 30) p += 0.14;
    else p += 0.03;
  } else if (style === "truc_quan") {
    if (traits?.isVisual || round === "vcnv" || round === "tangToc") p += 0.13;
  } else if (style === "but_pha") {
    if (mentalEval.mental.mood === "hyped" || mentalEval.mental.mood === "clutch") p += 0.11;
    else if (mentalEval.mental.mood === "nervous") p -= 0.06;
    if ((traits?.points ?? 0) >= 30) p += 0.06;
  } else {
    p += 0.04;
  }

  p += difficulty ? difficulty.accuracyDelta : difficultyDelta;
  p += mentalEval.accuracyDelta;

  const composureNorm = clamp(profile.composure / 100, 0, 1);
  const boldnessNorm = clamp(profile.boldness / 100, 0, 1);
  const hasTrap = detectTunnelVisionTrap(questionText, correctAnswer);
  if (hasTrap) {
    const rushOverconfidence =
      (mentalEval.mental.mood === "hyped" || style === "toc_do") && boldnessNorm >= 0.72
        ? 0.06
        : 0;
    const trapPenalty =
      (0.07 + (1 - composureNorm) * 0.11 + rushOverconfidence) * (difficulty?.tier === "trivial" ? 0.15 : 1);
    p -= trapPenalty;
  }
  if ((isStealAttempt || round === "veDich") && heardWrongAnswers && heardWrongAnswers.length > 0) {
    const interference = (1 - composureNorm) * (mentalEval.mental.mood === "nervous" ? 0.09 : 0.05);
    p -= interference;
  }

  const floor = difficulty?.minAccuracyFloor ?? 0.05;
  return clamp(Math.max(p, floor), 0.05, 0.99);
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

const MANAGEMENT_VCNV_DISTRACTORS = [
  "VỐN", "LÃI", "RỦI RO", "CƠ CẤU", "BỘ MÁY", "UY TÍN", "GIÁ TRỊ", "QUẢN LÝ", "TỔ CHỨC",
  "NHÂN SỰ", "ĐỐI TÁC", "TÀI SẢN", "KẾ TOÁN", "CHI PHÍ", "HỢP TÁC", "ĐẦU TƯ",
  "ĐỘNG LỰC", "MỤC TIÊU", "QUẢN TRỊ", "KẾ HOẠCH", "LÃNH ĐẠO", "CHỈ TIÊU", "GIÁM SÁT",
  "KIỂM SOÁT", "ĐIỀU HÀNH", "DOANH THU", "LỢI NHUẬN", "NGUỒN LỰC", "PHỐI HỢP",
  "HOẠCH ĐỊNH", "PHÂN QUYỀN", "CHIẾN LƯỢC", "THỊ TRƯỜNG", "KHÁCH HÀNG", "CẠNH TRANH", "CHUYÊN MÔN",
  "THƯƠNG HIỆU", "NHÀ QUẢN TRỊ", "TÁI CẤU TRÚC", "CHẤT LƯỢNG", "HIỆU QUẢ",
  "DOANH NGHIỆP", "CHUYỂN ĐỔI SỐ", "QUẢN TRỊ RỦI RO", "CHUỖI CUNG ỨNG",
  "QUẢN TRỊ NHÂN LỰC", "HỆ THỐNG THÔNG TIN", "QUẢN LÝ CHẤT LƯỢNG",
  "THƯƠNG MẠI ĐIỆN TỬ", "CHĂM SÓC KHÁCH HÀNG", "KẾ HOẠCH CHIẾN LƯỢC",
];

/**
 * Broad length-balanced Vietnamese VCNV distractor pools covering 3..16 characters
 * across all 6 Olympia subject domains so Bots match visible row/CNV letter counts.
 */
const VCNV_DOMAIN_DISTRACTORS: Record<BotSubjectDomain, string[]> = {
  toan_tin: [
    "GÓC", "TAM", "TOÁN", "TÍCH", "ĐỒ THỊ", "VECTƠ", "ĐA GIÁC", "HÌNH HỌC", "BÁN KÍNH",
    "THỂ TÍCH", "SỐ NGUYÊN", "CHUỖI SỐ", "THUẬT TOÁN", "NGUYÊN HÀM", "HÀM SỐ BẬC",
    "PHƯƠNG TRÌNH", "XÁC SUẤT SỐ", "BẤT ĐẲNG THỨC", "TRÍ TUỆ NHÂN TẠO",
    "TOÁN HỌC RỜI RẠC", "XÁC SUẤT THỐNG KÊ", "CÔNG NGHỆ THÔNG TIN",
  ],
  ly_hoa: [
    "OXY", "KHÍ", "AXIT", "MUỐI", "HYDRO", "ĐIỆN ÁP", "KIM LOẠI", "PHẢN ỨNG", "ĐIỆN TRỞ",
    "QUANG HỢP", "NGUYÊN TỬ", "NHIỆT NĂNG", "NĂNG LƯỢNG", "CHẤT XÚC TÁC", "ÁP SUẤT KHÍ",
    "ĐỊNH LUẬT ÔM", "BẢNG TUẦN HOÀN", "CÂN BẰNG HÓA HỌC", "NĂNG LƯỢNG TÁI TẠO",
    "PHÓNG XẠ HẠT NHÂN", "VẬT LÝ NGUYÊN TỬ",
  ],
  sinh_dia: [
    "GEN", "TIM", "SÔNG", "BIỂN", "PHỔI", "ĐỊA LÝ", "TẾ BÀO", "HỒNG CẦU", "CHÂU LỤC",
    "TRÁI ĐẤT", "ĐỒNG BẰNG", "NÚI CAO", "SINH QUYỂN", "HỆ SINH THÁI", "RỪNG NGẬP MẶN",
    "QUANG HỢP CÂY", "CHUYỂN HÓA CHẤT", "ĐA DẠNG SINH HỌC", "BIẾN ĐỔI KHÍ HẬU",
    "BẢO VỆ MÔI TRƯỜNG", "TÀI NGUYÊN THIÊN NHIÊN",
  ],
  van_su: [
    "VUA", "THƠ", "SỬ KÝ", "NHÀ LÝ", "VĂN HỌC", "LỊCH SỬ", "ĐỘC LẬP", "NHÀ TRẦN", "ĐẠI VIỆT",
    "CÁCH MẠNG", "BẠCH ĐẰNG", "THỐNG NHẤT", "TRUYỆN KIỀU", "ĐIỆN BIÊN PHỦ", "PHONG KIẾN",
    "TỔNG KHỞI NGHĨA", "VĂN HÓA DÂN GIAN", "CHIẾN DỊCH LỊCH SỬ", "TUYÊN NGÔN ĐỘC LẬP",
  ],
  anh_nghe_thuat: [
    "HÁT", "CHÈO", "NHẠC", "PIANO", "QUAN HỌ", "HỘI HỌA", "CA TRÙ", "GIAI ĐIỆU", "CẢI LƯƠNG",
    "NGHỆ THUẬT", "SÂN KHẤU", "NHẠC CỔ ĐIỂN", "ÂM NHẠC DÂN TỘC", "DI SẢN VĂN HÓA",
    "KIẾN TRÚC CỔ ĐIỂN", "NHÃ NHẠC CUNG ĐÌNH", "MỸ THUẬT HIỆN ĐẠI",
  ],
  hieu_biet_chung: [
    "HỌC", "SÁCH", "NƯỚC", "HÀ NỘI", "BÓNG ĐÁ", "OLYMPIC", "THỂ THAO", "VIỆT NAM",
    "GIÁO DỤC", "CÔNG NGHỆ", "TRI THỨC", "VĂN HIẾN", "TRUYỀN THỐNG", "CỘNG ĐỒNG MẠNG",
    "BẢO TỒN DI SẢN", "ĐOÀN KẾT DÂN TỘC", "KHOA HỌC KỸ THUẬT", "AN TOÀN GIAO THÔNG",
  ],
};

/**
 * Formats a Bot's spoken answer with natural Vietnamese Olympia speech patterns
 * ("uhm...", "à...", "dạ...", "em xin trả lời là...") or ultra-snappy rapid-fire
 * phrasing for O13-O22 timed Khởi Động.
 */
/**
 * Builds an authentic, grounded Vietnamese Olympia contestant explanation for a CNV bell press,
 * quoting the ACTUAL opened horizontal row words and exact letter count — never empty generic filler!
 */
export interface VcnvRowContextDetail {
  answer: string;
  hint?: string;
  explanation?: string;
}

function summarizeRowClueConcept(row: VcnvRowContextDetail): string {
  const ans = String(row.answer || "").trim();
  const src = String(row.explanation || row.hint || "").trim();
  if (!src) return ans;
  let cleaned = src
    .split(/[.!?]/)[0]
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Strip trailing question tails ("... được gọi là gì", "... là gì", "... nào?")
  cleaned = cleaned
    .replace(/\s*(?:được gọi là gì|được gọi là từ gì|gọi tắt là gì|gọi là gì|là gì|là từ nào|là ai|ở đâu|khi nào|bao nhiêu)\??$/i, "")
    .trim();
  // If explanation starts directly with the answer ("Khảo sát giúp thu thập..."), drop repeated leading answer
  const escAns = ans.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (escAns) {
    cleaned = cleaned.replace(new RegExp(`^${escAns}\\s*(?:là|giúp|dùng để|biểu thị|thể hiện)?\\s*`, "i"), "").trim();
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 3) return ans;
  const snippet = words.slice(0, 11).join(" ").replace(/[,:;]+$/, "");
  return `${ans} (gắn với ${snippet.charAt(0).toLowerCase()}${snippet.slice(1)})`;
}

export function interpretVisualCornerImagery(opts: {
  keyword: string;
  contextText: string;
  visualClues?: string[];
  cornerLabels?: string[];
  pieceDescriptions?: string[];
  piecesRevealed?: boolean[];
}): string {
  // 1. Prefer verified real descriptions of the ACTUALLY revealed pieces (no fabricated regex guesses!)
  if (Array.isArray(opts.pieceDescriptions) && opts.pieceDescriptions.length > 0 && Array.isArray(opts.piecesRevealed)) {
    const visibleDescs: string[] = [];
    opts.piecesRevealed.forEach((open, idx) => {
      if (open && opts.pieceDescriptions?.[idx]?.trim()) {
        const label = VCNV_CORNER_LABELS[idx] || `mảnh ghép số ${idx + 1}`;
        visibleDescs.push(`${label} cho thấy ${opts.pieceDescriptions[idx].trim()}`);
      }
    });
    if (visibleDescs.length === 1) return visibleDescs[0];
    if (visibleDescs.length >= 2) return `${visibleDescs[0]} cùng với ${visibleDescs[1]}`;
  }

  // 2. Fallback to honest pixel-measured clues from the visible L-shaped / center patch
  const rawClues = (opts.visualClues || []).filter(Boolean);
  if (rawClues.length >= 2) {
    return `${rawClues[0]} và ${rawClues[1]}`;
  }
  if (rawClues.length === 1) {
    return rawClues[0];
  }
  const corner = opts.cornerLabels?.[0] || "mảnh ghép vừa mở";
  return `${corner} vừa lật mở đã gợi lên bối cảnh trực quan khá rõ`;
}

/**
 * Generates a dynamic, context-aware MC follow-up question after a contestant rings CNV.
 * Progressively reduces questioning for later contestants (2nd, 3rd+) so the show stays brisk & natural.
 * Returns `null` when MC should skip the follow-up and go straight to verdict.
 */
export function buildDynamicCnvMcFollowUp(opts: {
  botName: string;
  spokenKeyword: string;
  actualOpenedRows: number;
  actualPiecesCount: number;
  attemptNumber: number;
  prevWrongKeywords?: string[];
  rng?: () => number;
}): string | null {
  const rng = opts.rng ?? Math.random;
  const { botName, spokenKeyword, actualOpenedRows, actualPiecesCount, attemptNumber } = opts;
  const prevWrongCount = opts.prevWrongKeywords?.length ?? 0;

  // 3rd+ contestant ringing CNV: keep ultra-brief or skip follow-up entirely (~50%)
  if (attemptNumber >= 3) {
    if (rng() < 0.5) return null;
    const ultraShort = [
      `Nhanh gọn thôi ${botName}, cơ sở nào để bạn chốt ${spokenKeyword}?`,
      `${botName} có thể nói thật ngắn lý do chọn ${spokenKeyword} không?`,
    ];
    return ultraShort[Math.floor(rng() * ultraShort.length)];
  }

  // 2nd contestant ringing CNV: shorter 1-line contextual follow-up acknowledging prior attempt
  if (attemptNumber === 2) {
    const secondTemplates = prevWrongCount > 0
      ? [
          `Sau câu trả lời chưa chính xác vừa rồi, điều gì khiến ${botName} tự tin chọn ${spokenKeyword}?`,
          `Bạn ${botName} chọn hướng khác là ${spokenKeyword} — ngắn gọn thôi, bạn căn cứ vào dữ kiện nào?`,
          `Không ngại áp lực sau lượt trước, vì sao ${botName} lại chốt ${spokenKeyword}?`,
        ]
      : [
          `Còn bạn ${botName}, ngắn gọn thôi, dữ kiện nào giúp bạn nghĩ tới ${spokenKeyword}?`,
          `Vì sao bạn ${botName} lại quyết định chốt từ khóa ${spokenKeyword}?`,
        ];
    return secondTemplates[Math.floor(rng() * secondTemplates.length)];
  }

  // 1st contestant ringing CNV: full varied contextual phrasing (never mentions "0 góc ảnh"!)
  if (actualPiecesCount === 0) {
    const zeroPieceTemplates =
      actualOpenedRows === 0
        ? [
            `Ồ, chưa có hàng ngang hay góc ảnh nào được lật mở mà ${botName} đã bấm chuông cực kỳ táo bạo! Điều gì khiến bạn chọn ${spokenKeyword}?`,
            `Thật bất ngờ khi chưa mở bất kỳ dữ kiện nào mà ${botName} đã chốt ${spokenKeyword} — bạn dựa vào suy đoán nào vậy?`,
          ]
        : [
            `Chưa có góc ảnh nào mở ra, mới chỉ có ${actualOpenedRows} hàng ngang thôi mà ${botName} đã bấm chuông rất quyết đoán! Vì sao là ${spokenKeyword}?`,
            `Ồ, ${botName} không cần chờ hình ảnh luôn — mới từ ${actualOpenedRows} hàng ngang, cơ sở nào đưa bạn tới ${spokenKeyword}?`,
          ];
    return zeroPieceTemplates[Math.floor(rng() * zeroPieceTemplates.length)];
  }

  if (actualOpenedRows <= 2) {
    const earlyTemplates = [
      `Mới có ${actualOpenedRows} hàng ngang và ${actualPiecesCount} góc ảnh mà ${botName} đã bấm chuông rất sớm! Bạn liên kết chúng ra ${spokenKeyword} như thế nào?`,
      `Khá nhanh tay! Từ ${actualOpenedRows} hàng ngang cùng ${actualPiecesCount} mảnh ghép vừa mở, điều gì khiến ${botName} tự tin chốt ${spokenKeyword}?`,
    ];
    return earlyTemplates[Math.floor(rng() * earlyTemplates.length)];
  }

  const midLateTemplates = [
    `Với ${actualOpenedRows} hàng ngang và ${actualPiecesCount} góc ảnh đã lộ diện, bạn ${botName} hãy chia sẻ cách xâu chuỗi dẫn tới ${spokenKeyword} nhé!`,
    `Dữ kiện đã khá rõ với ${actualPiecesCount} góc ảnh — vì sao ${botName} lại lựa chọn từ khóa ${spokenKeyword}?`,
  ];
  return midLateTemplates[Math.floor(rng() * midLateTemplates.length)];
}

export interface PriorWrongCnvAttempt {
  seatName?: string;
  keyword: string;
  openedRowsCount?: number;
  piecesRevealedCount?: number;
}

export function buildRealisticCnvReasoning(opts: {
  spokenKeyword: string;
  openedRowAnswers: string[];
  openedRowDetails?: VcnvRowContextDetail[];
  keywordLength: number;
  piecesRevealedCount: number;
  willBeCorrect: boolean;
  visualClues?: string[];
  cornerLabels?: string[];
  pieceDescriptions?: string[];
  piecesRevealed?: boolean[];
  prevWrongAttempts?: PriorWrongCnvAttempt[];
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const kw = String(opts.spokenKeyword || "").trim().toUpperCase();
  const rows = opts.openedRowAnswers
    .map((r) => String(r || "").trim())
    .filter(Boolean);
  const details: VcnvRowContextDetail[] =
    opts.openedRowDetails && opts.openedRowDetails.length > 0
      ? opts.openedRowDetails.filter((d) => String(d.answer || "").trim().length > 0)
      : rows.map((answer) => ({ answer }));
  const rowSummaries = details.map(summarizeRowClueConcept);
  const rowContextText = details
    .map((d) => `${d.answer} ${d.hint || ""} ${d.explanation || ""}`)
    .join(" ");
  const lenText = opts.keywordLength > 0 ? `${opts.keywordLength} chữ cái` : "số chữ cái gợi ý";
  const hasImagePieces = (opts.piecesRevealedCount ?? 0) > 0;
  const imagery = hasImagePieces
    ? interpretVisualCornerImagery({
        keyword: kw,
        contextText: rowContextText,
        visualClues: opts.visualClues,
        cornerLabels: opts.cornerLabels,
        pieceDescriptions: opts.pieceDescriptions,
        piecesRevealed: opts.piecesRevealed,
      })
    : "";

  const prevAttempts = (opts.prevWrongAttempts ?? []).filter(
    (a) => a && String(a.keyword || "").trim().length > 0 && a.keyword.trim().toUpperCase() !== kw
  );
  if (prevAttempts.length > 0) {
    const prev = prevAttempts[prevAttempts.length - 1];
    const prevName = prev.seatName ? `bạn ${prev.seatName}` : "bạn thi trước";
    const prevKw = prev.keyword.trim().toUpperCase();
    const sharedRows =
      rowSummaries.length >= 2
        ? `${rowSummaries[0]} và ${rowSummaries[1]}`
        : rowSummaries.length === 1
        ? `${rowSummaries[0]}`
        : imagery || "mạch chủ đề gợi ý";
    const hadNewRow =
      prev.openedRowsCount != null && rows.length > prev.openedRowsCount && rowSummaries.length > 0;
    const hadNewPiece =
      prev.piecesRevealedCount != null && (opts.piecesRevealedCount ?? 0) > prev.piecesRevealedCount && Boolean(imagery);
    const newestRow = rowSummaries[rowSummaries.length - 1];
    const pivotEvidence = hadNewRow && hadNewPiece
      ? `dữ kiện hàng ngang mới ${newestRow} cùng ${imagery}`
      : hadNewRow
      ? `dữ kiện hàng ngang mới ${newestRow}`
      : hadNewPiece
      ? `góc ảnh vừa mở (${imagery})`
      : rowSummaries.length >= 2 && imagery
      ? `mối liên kết chặt hơn giữa ${rowSummaries[rowSummaries.length - 1]} với ${imagery}`
      : rowSummaries.length >= 1
      ? `trọng tâm trực tiếp hơn từ ${rowSummaries[0]}${imagery ? ` kết hợp ${imagery}` : ""}`
      : imagery || `góc tiếp cận trực diện ${lenText}`;

    const commonGround = imagery && sharedRows !== imagery
      ? `${sharedRows}, chi tiết ${imagery} và cùng ${lenText}`
      : `${sharedRows} và cùng ${lenText}`;

    if (hadNewRow || hadNewPiece) {
      return `Dạ, em có chung suy nghĩ với ${prevName} ở chỗ ${commonGround} đều gợi mở về lĩnh vực này; tuy nhiên khi có thêm ${pivotEvidence}, em thấy ${prevKw} chưa khớp trọn vẹn chi tiết mới mà từ khóa ${kw} mới bao quát đúng bản chất nhất nên em chọn ${kw} ạ!`;
    }
    const templates = [
      `Dạ, em đồng tình với ${prevName} ở mạch liên hệ từ ${commonGround}; nhưng sự khác biệt khiến em chọn ${kw} thay vì ${prevKw} là khi đối chiếu kỹ ${pivotEvidence}, ${kw} mới là đáp án gắn trực tiếp nhất với cốt lõi gợi ý ạ!`,
      `Dạ, em cũng có chung hướng suy luận ban đầu với ${prevName} qua ${commonGround}, nhưng khác ở chỗ em bám sát ${pivotEvidence} hơn thay vì rẽ sang ${prevKw}, nên em quyết định chốt phương án ${kw} ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }

  if (!opts.willBeCorrect) {
    if (!hasImagePieces) {
      if (rowSummaries.length >= 2) {
        return `Dạ, từ hai hàng ngang ${rowSummaries[0]} và ${rowSummaries[1]} cùng số lượng ${lenText}, em thử liên hệ về khái niệm ${kw} dù vẫn còn hơi mạo hiểm ạ!`;
      }
      if (rowSummaries.length === 1) {
        return `Dạ, mới chỉ từ dữ kiện hàng ngang ${rowSummaries[0]} và số lượng ${lenText}, em thử đoán hướng trọng tâm sang ${kw} ạ!`;
      }
      return `Dạ, đối chiếu ${lenText} nên em thử phán đoán mạnh dạn là ${kw} ạ!`;
    }
    if (rowSummaries.length >= 2) {
      return `Dạ, từ hai dữ kiện ${rowSummaries[0]} và ${rowSummaries[1]} kết hợp với ${imagery}, em thử liên hệ về khái niệm ${kw} dù vẫn còn hơi mạo hiểm ạ!`;
    }
    if (rowSummaries.length === 1) {
      return `Dạ, từ dữ kiện ${rowSummaries[0]} cùng ${imagery}, em thử đoán hướng trọng tâm sang ${kw} (${lenText}) ạ!`;
    }
    return `Dạ, nhìn ${imagery} và đối chiếu ${lenText} nên em thử phán đoán mạnh dạn là ${kw} ạ!`;
  }

  if (!hasImagePieces) {
    if (rowSummaries.length >= 3) {
      return `Dạ, cả ba hàng ngang ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} đều liên kết chặt chẽ với chủ đề trung tâm là ${kw}, vừa khớp ${lenText} nên em tự tin bấm chuông ạ!`;
    }
    if (rowSummaries.length === 2) {
      return `Dạ, hai hàng ngang ${rowSummaries[0]} và ${rowSummaries[1]} cùng hướng trực tiếp về hoạt động ${kw}, đối chiếu vừa khớp ${lenText} nên em chốt đáp án là ${kw} ạ!`;
    }
    if (rowSummaries.length === 1) {
      return `Dạ, tuy mới mở một hàng ngang ${rowSummaries[0]}, nhưng từ ý nghĩa của từ khóa này kết hợp số lượng ${lenText}, em liên kết ngay tới trọng tâm ${kw} nên quyết định bấm chuông sớm ạ!`;
    }
    return `Dạ, dựa vào số lượng ${lenText} và phán đoán chủ đề, em quyết định bấm chuông trả lời ${kw} ạ!`;
  }

  if (rowSummaries.length >= 3) {
    const templates = [
      `Dạ, cả ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} đều là những khía cạnh trực tiếp xoay quanh việc nghiên cứu và vận hành ${kw}; cộng thêm ${imagery} càng khẳng định trọng tâm hướng tới chính là ${kw} (${lenText}) ạ!`,
      `Dạ, khi ghép ba dữ kiện ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} với ${imagery}, em thấy tất cả đều liên kết chặt chẽ với đối tượng trung tâm là ${kw}, vừa khớp ${lenText} ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  if (rowSummaries.length === 2) {
    const templates = [
      `Dạ, hai hàng ngang ${rowSummaries[0]} và ${rowSummaries[1]} cùng phản ánh các bước cốt lõi để phân tích ${kw}; kết hợp với ${imagery}, em xâu chuỗi hai mảng thông tin này và chốt đáp án trọng tâm là ${kw} (${lenText}) ạ!`,
      `Dạ, hai dữ kiện ${rowSummaries[0]} cùng ${rowSummaries[1]} đều gắn trực tiếp với hoạt động ${kw}, hơn nữa ${imagery} đã minh họa rất rõ điều đó nên em tự tin bấm chuông trả lời ${kw} ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  if (rowSummaries.length === 1) {
    const templates = [
      `Dạ, dữ kiện hàng ngang ${rowSummaries[0]} là hoạt động gắn chặt với việc tìm hiểu ${kw}; cộng với việc ${imagery}, em liên kết ngay hai dữ kiện này lại và xác định từ khóa trọng tâm là ${kw} (${lenText}) ạ!`,
      `Dạ, tuy mới mở ${rowSummaries[0]}, nhưng từ ý nghĩa hàng ngang này kết hợp cùng ${imagery}, bức tranh toàn cảnh đã hướng thẳng về trọng tâm ${kw} (${lenText}) nên em quyết định bấm chuông sớm ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  return `Dạ, quan sát kỹ ${imagery}, em mường tượng ngay ra chủ đề trung tâm là ${kw} và đối chiếu vừa khít ${lenText} nên bấm chuông trả lời luôn ạ!`;
}

/**
 * Formats a contestant's natural spoken Về Đích package selection.
 */
export function buildVeDichPackageSpeech(points: number[]): string {
  if (!points.length) return "Dạ, em xin chọn gói câu hỏi này ạ!";
  const allSame = points.every((p) => p === points[0]);
  if (allSame && points.length === 3) {
    return `Dạ, em xin chọn gói ba câu ${points[0]} điểm ạ!`;
  }
  if (allSame && points.length === 2) {
    return `Dạ, em xin chọn gói hai câu ${points[0]} điểm ạ!`;
  }
  return `Dạ, em xin chọn gói ${points.join(", ")} điểm ạ!`;
}

const SEMANTIC_SPOKEN_ALIASES: Array<{ keys: string[]; variants: string[] }> = [
  { keys: ["o2", "oxy", "oxi", "khi oxy", "khi oxi"], variants: ["Khí oxy", "Oxy", "O2"] },
  { keys: ["co2", "cacbonic", "khi cacbonic", "cacbon dioxit"], variants: ["Khí cacbonic", "CO2", "Cacbon đioxit"] },
  { keys: ["h2o", "nuoc"], variants: ["Nước", "H2O"] },
  { keys: ["nacl", "muoi an", "natri clorua"], variants: ["Muối ăn", "Natri clorua", "NaCl"] },
  { keys: ["h2", "hidro", "hydro", "khi hidro"], variants: ["Khí hiđro", "Hiđro"] },
  { keys: ["n2", "nito", "khi nito"], variants: ["Khí nitơ", "Nitơ"] },
  { keys: ["fe", "sat"], variants: ["Sắt", "Kim loại sắt"] },
  { keys: ["au", "vang"], variants: ["Vàng", "Kim loại vàng"] },
  { keys: ["ag", "bac"], variants: ["Bạc", "Kim loại bạc"] },
  { keys: ["cu", "dong"], variants: ["Đồng", "Kim loại đồng"] },
  { keys: ["ho chi minh", "chu tich ho chi minh", "bac ho"], variants: ["Chủ tịch Hồ Chí Minh", "Bác Hồ", "Hồ Chí Minh"] },
  { keys: ["tp.hcm", "tp hcm", "tphcm", "thanh pho ho chi minh"], variants: ["Thành phố Hồ Chí Minh", "Sài Gòn", "TP.HCM"] },
  { keys: ["ha noi", "thu do ha noi"], variants: ["Thủ đô Hà Nội", "Hà Nội"] },
  { keys: ["viet nam", "nuoc viet nam"], variants: ["Việt Nam", "Nước Việt Nam"] },
  { keys: ["my", "hoa ky", "nuoc my", "usa"], variants: ["Hoa Kỳ", "Nước Mỹ", "Mỹ"] },
  { keys: ["anh", "nuoc anh", "vuong quoc anh", "uk"], variants: ["Nước Anh", "Vương quốc Anh"] },
  { keys: ["phap", "nuoc phap"], variants: ["Nước Pháp", "Pháp"] },
  { keys: ["nhat ban", "nuoc nhat"], variants: ["Nhật Bản", "Nước Nhật"] },
  { keys: ["trung quoc"], variants: ["Trung Quốc", "Đất nước Trung Quốc"] },
  { keys: ["mat troi"], variants: ["Mặt Trời", "Ngôi sao Mặt Trời"] },
  { keys: ["trai dat"], variants: ["Trái Đất", "Hành tinh Trái Đất"] },
];

/**
 * Generates a natural, semantically equivalent spoken correct answer for oral rounds
 * (Khởi Động, Về Đích, Câu Hỏi Phụ) so AI Bots sound like real contestants instead of
 * parroting parenthetical annotations or rigid exam key strings verbatim.
 */
export function generateNaturalCorrectAnswer(opts: {
  correctAnswer: string;
  acceptedAnswers?: string[];
  questionText?: string;
  rapidFire?: boolean;
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const raw = String(opts.correctAnswer ?? "").trim();
  if (!raw) return "";

  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    const clean = val.replace(/\s+/g, " ").trim();
    if (!clean) return;
    if (!candidates.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  };

  // 1. Strip parenthetical notes/abbreviations (e.g. "Định vị thương hiệu (Brand Positioning)")
  const parenMatch = raw.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch) {
    const mainPart = parenMatch[1].trim();
    const innerPart = parenMatch[2].trim();
    if (mainPart) pushUnique(mainPart);
    // Keep inner synonym only if it looks like a real spoken phrase (not a pure uppercase acronym like KHLCNT)
    if (innerPart && innerPart.length >= 3 && !/^[A-Z0-9._-]+$/.test(innerPart)) {
      pushUnique(innerPart);
    }
  } else {
    // Split slash-separated alternates ("A / B")
    const slashParts = raw.split(/\s*[/;]\s*/).map((p) => p.trim()).filter(Boolean);
    if (slashParts.length > 1) {
      slashParts.forEach(pushUnique);
    } else {
      pushUnique(raw);
    }
  }

  // 2. Include natural acceptedAnswers (skip purely accent-stripped ASCII duplicates)
  const hasVietnameseDiacritics = /[^\x00-\x7F]/.test(raw);
  if (Array.isArray(opts.acceptedAnswers)) {
    for (const acc of opts.acceptedAnswers) {
      const cleanAcc = String(acc ?? "").trim();
      if (!cleanAcc) continue;
      if (hasVietnameseDiacritics && !/[^\x00-\x7F]/.test(cleanAcc) && normalizeAnswer(cleanAcc) === normalizeAnswer(raw)) {
        continue;
      }
      pushUnique(cleanAcc);
    }
  }

  // 3. Semantic spoken aliases (chemical formulas, places, historical figures)
  const baseForAlias = candidates[0] || raw;
  const baseNorm = stripAccentsLower(baseForAlias).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  for (const group of SEMANTIC_SPOKEN_ALIASES) {
    if (group.keys.includes(baseNorm)) {
      group.variants.forEach(pushUnique);
      break;
    }
  }

  // Pick candidate: prefer natural variants (~50% alternate when available, otherwise clean primary)
  let chosen = candidates[0] || raw;
  if (candidates.length > 1 && rng() < 0.55) {
    const altIdx = 1 + Math.floor(rng() * (candidates.length - 1));
    chosen = candidates[altIdx];
  }

  // 4. Natural currency/unit verbalization
  chosen = chosen
    .replace(/(?<![A-Za-zÀ-ỹ])VNĐ(?![A-Za-zÀ-ỹ])|\bVND\b/gi, "đồng")
    .replace(/\bUSD\b/gi, "đô la Mỹ")
    .replace(/\s+/g, " ")
    .trim();

  // 5. Light question-context phrasing when not in rapid-fire 60s mode
  if (!opts.rapidFire && opts.questionText) {
    const qNorm = stripAccentsLower(opts.questionText);
    if (/^\d{4}$/.test(chosen)) {
      const yearNum = Number(chosen);
      if (yearNum >= 1000 && yearNum <= 2100 && /\b(nam nao|vao nam|nam bao nhieu)\b/.test(qNorm) && rng() < 0.55) {
        chosen = `Năm ${chosen}`;
      }
    } else if (/^\d+(?:[.,]\d+)?%$/.test(chosen) && rng() < 0.5) {
      chosen = chosen.replace("%", " phần trăm");
    } else if (/^\d+(?:[.,]\d+)?$/.test(chosen) && rng() < 0.45) {
      if (/\bbao nhieu phan tram\b/.test(qNorm)) chosen = `${chosen} phần trăm`;
      else if (/\bbao nhieu do\b/.test(qNorm)) chosen = `${chosen} độ`;
      else if (/\bbao nhieu nguoi\b|\bbao nhieu dap vien\b/.test(qNorm)) chosen = `${chosen} người`;
    }
  }

  return chosen;
}

export function formatNaturalSpokenAnswer(opts: {
  rawAnswer: string;
  isCorrect: boolean;
  mood: BotMood;
  rapidFire?: boolean;
  hesitant?: boolean;
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const clean = String(opts.rawAnswer ?? "").trim();
  if (/nhường các bạn|chưa nhớ|quên mất|không nhớ|em chịu|thôi bỏ qua|em quên/i.test(clean)) {
    return clean;
  }
  if (!clean || /^em xin bỏ qua/i.test(clean) || /^bỏ qua/i.test(clean)) {
    if (opts.rapidFire) {
      const rapidSkips = ["Bỏ qua ạ!", "Thôi bỏ qua!", "Bỏ qua!", "Em quên!"];
      return rapidSkips[Math.floor(rng() * rapidSkips.length)];
    }
    const shortSkips = ["Thôi bỏ qua ạ!", "Em quên mất!", "Em không nhớ ạ!", "Bỏ qua ạ!", "Em chịu ạ!"];
    return shortSkips[Math.floor(rng() * shortSkips.length)];
  }
  if (opts.rapidFire) {
    // O13-O21 & O22 timed Khởi Động: crisp & clear, never verbose
    if (opts.hesitant) {
      return rng() < 0.5 ? `À... ${clean}!` : `${clean} ạ!`;
    }
    return rng() < 0.25 ? `${clean} ạ!` : clean;
  }

  if (opts.mood === "nervous") {
    const nervousTemplates = [
      `Uhm... ${clean} ạ!`,
      `À... ${clean} ạ!`,
      `Dạ... ${clean} ạ!`,
    ];
    return nervousTemplates[Math.floor(rng() * nervousTemplates.length)];
  }

  if (opts.mood === "hyped" || opts.mood === "clutch") {
    const confidentTemplates = [
      `Dạ, ${clean} ạ!`,
      `${clean} ạ!`,
      `${clean}!`,
    ];
    return confidentTemplates[Math.floor(rng() * confidentTemplates.length)];
  }

  const calmTemplates = [
    `Dạ, ${clean} ạ!`,
    `${clean} ạ!`,
    `À, ${clean} ạ!`,
    `Uhm... ${clean} ạ!`,
  ];
  return calmTemplates[Math.floor(rng() * calmTemplates.length)];
}

/**
 * Generates a realistic wrong answer (0ms, zero gibberish) tailored to the round:
 * - VCNV: matches exact (or ±1) letter count when possible.
 * - Tăng Tốc: numeric offset, sequence swap (A-C-B-D), rare (~10%) witty candid student answer, or same-domain distractor.
 * - Oral: same-domain distractor or realistic "Em xin bỏ qua câu này ạ!".
 */
const LEADERSHIP_STYLE_DISTRACTORS = [
  "Lãnh đạo dân chủ",
  "Lãnh đạo độc đoán",
  "Lãnh đạo tự do",
  "Lãnh đạo định hướng",
  "Lãnh đạo chuyển đổi",
  "Lãnh đạo giao dịch",
  "Lãnh đạo ủy quyền",
];

const MANAGEMENT_PERSON_DISTRACTORS = [
  "Henri Fayol",
  "Max Weber",
  "Abraham Maslow",
  "Philip Kotler",
  "Peter Drucker",
  "Michael Porter",
  "Elton Mayo",
  "Douglas McGregor",
  "Frederick Taylor",
  "Henry Mintzberg",
];

const LITERATURE_PERSON_DISTRACTORS = [
  "Nguyễn Du",
  "Nam Cao",
  "Xuân Diệu",
  "Huy Cận",
  "Ngô Tất Tố",
  "Vũ Trọng Phụng",
  "Kim Lân",
  "Nguyễn Tuân",
];

const HISTORY_PERSON_DISTRACTORS = [
  "Trần Hưng Đạo",
  "Lý Thường Kiệt",
  "Quang Trung",
  "Lê Lợi",
  "Ngô Quyền",
  "Lý Thái Tổ",
  "Đinh Bộ Lĩnh",
  "Nguyễn Trãi",
];

const MATH_CS_PERSON_DISTRACTORS = [
  "Pythagore",
  "Euler",
  "Gauss",
  "Euclid",
  "Descartes",
  "Alan Turing",
  "Lê Văn Thiêm",
];

const PHYSICS_CHEM_PERSON_DISTRACTORS = [
  "Isaac Newton",
  "Albert Einstein",
  "Marie Curie",
  "Dmitri Mendeleev",
  "Galileo Galilei",
  "Michael Faraday",
  "Blaise Pascal",
];

const BIO_MED_PERSON_DISTRACTORS = [
  "Charles Darwin",
  "Gregor Mendel",
  "Louis Pasteur",
  "Alexandre Yersin",
  "Hippocrates",
];

const ART_MUSIC_PERSON_DISTRACTORS = [
  "Wolfgang Mozart",
  "Ludwig van Beethoven",
  "Pablo Picasso",
  "Leonardo da Vinci",
  "Văn Cao",
  "Trịnh Công Sơn",
];

const GENERAL_PERSON_DISTRACTORS = [
  ...PHYSICS_CHEM_PERSON_DISTRACTORS.slice(0, 4),
  ...BIO_MED_PERSON_DISTRACTORS.slice(0, 2),
  "Aristotle",
  "Thomas Edison",
];

const SEMANTIC_OPPOSITE_PAIRS: Array<[string, string]> = [
  ["có", "Không"],
  ["đúng", "Sai"],
  ["tăng", "Giảm"],
  ["tăng lên", "Giảm đi"],
  ["lớn hơn", "Nhỏ hơn"],
  ["cực đại", "Cực tiểu"],
  ["tối đa", "Tối thiểu"],
  ["bi quan", "Lạc quan"],
  ["nội sinh", "Ngoại sinh"],
  ["chủ quan", "Khách quan"],
  ["đồng biến", "Nghịch biến"],
  ["thuận chiều", "Ngược chiều"],
];

export function generatePlausibleWrongAnswer(opts: {
  correctAnswer: string;
  domain: BotSubjectDomain;
  mode: "vcnv" | "tangToc" | "oral";
  questionText?: string;
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  allowSkip?: boolean;
  veDichOwnerMode?: boolean;
  forceConcreteGuess?: boolean;
  difficultyTier?: QuestionDifficultyTier;
  forbiddenAnswers?: string[];
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const allowSkip = opts.allowSkip !== false && !opts.forceConcreteGuess && !opts.veDichOwnerMode;
  const skipPhrase = () => {
    const skips = ["Bỏ qua ạ!", "Thôi bỏ qua!", "Em quên!", "Em không nhớ ạ!", "Em chịu ạ!"];
    return skips[Math.floor(rng() * skips.length)];
  };
  const hesitantBlankOral = () => {
    const blanks =
      opts.allowSkip === false || opts.veDichOwnerMode
        ? ["Em không chắc lắm ạ!", "Em chưa nhớ ra ạ!"]
        : ["Em quên mất!", "Em không nhớ ạ!", "Em chịu ạ!"];
    return blanks[Math.floor(rng() * blanks.length)];
  };

  const correct = String(opts.correctAnswer ?? "").trim();
  const correctNorm = normalizeAnswer(correct);
  const forbiddenNorm = new Set<string>(
    (opts.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
  );
  const isAllowed = (cand: string): boolean => {
    const n = normalizeAnswer(cand);
    return Boolean(n) && n !== correctNorm && !forbiddenNorm.has(n);
  };

  const pickNonMatching = (candidates: string[]): string | null => {
    const filtered = candidates.filter((c) => isAllowed(c));
    if (filtered.length === 0) return null;
    if (allowSkip && opts.mode === "oral" && rng() < 0.22) {
      return skipPhrase();
    }
    return filtered[Math.floor(rng() * filtered.length)];
  };

  const qLower = String(opts.questionText ?? "").toLowerCase();
  const qNorm = stripAccentsLower(opts.questionText ?? "");
  const isManagementOrEconQ =
    /\b(quan ly|quan tri|lanh dao|nha quan tri|nha quan ly|marketing|kinh te|kinh doanh|doanh nghiep|thuyet|thi truong|tai chinh|khach hang|nhan su|ke toan|to chuc|kiem soat|hoach dinh|quyet dinh|wald|maximin|maximax)\b/.test(
      qNorm
    );

  // 0a. Semantic Opposites & Confusable Mental-Rut Pairs (suy nghĩ lối mòn)
  if (opts.mode !== "vcnv") {
    for (const [a, b] of SEMANTIC_OPPOSITE_PAIRS) {
      const aNorm = normalizeAnswer(a);
      const bNorm = normalizeAnswer(b);
      if (correctNorm === aNorm && isAllowed(b)) return b;
      const capA = a.charAt(0).toUpperCase() + a.slice(1);
      if (correctNorm === bNorm && isAllowed(capA)) return capA;
    }
    const rutMatches = MENTAL_RUT_PAIRS
      .filter(([key, alt]) => correctNorm === normalizeAnswer(key) && isAllowed(alt))
      .map(([, alt]) => alt);
    if (rutMatches.length > 0 && rng() < 0.72) {
      return rutMatches[Math.floor(rng() * rutMatches.length)];
    }
  }

  // 0b. Strict Semantic Entity & Shape Matching so Bot NEVER answers off-topic nouns
  if (opts.mode !== "vcnv" && qNorm) {
    if (/\bphong cach\b/.test(qNorm) && /\b(lanh dao|quan ly|quan tri|nhan vien)\b/.test(qNorm)) {
      const picked = pickNonMatching(LEADERSHIP_STYLE_DISTRACTORS);
      if (picked) return picked;
    }

    if (isManagementOrEconQ && /\bky nang\b/.test(qNorm)) {
      const picked = pickNonMatching(["Kỹ năng kỹ thuật", "Kỹ năng nhân sự", "Kỹ năng tư duy"]);
      if (picked) return picked;
    }

    if (isManagementOrEconQ && /\bchuc nang\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hoạch định", "Tổ chức", "Lãnh đạo", "Kiểm soát"]);
      if (picked) return picked;
    }

    if (/\btieu chuan ra quyet dinh\b|\bra quyet dinh\b/.test(qNorm) && /\b(wald|laplace|hurwicz|maximin|maximax|minimax)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Maximax", "Maximin", "Minimax", "Hurwicz", "Laplace"]);
      if (picked) return picked;
    }

    // Sub-typed Person questions (Literature != History != Management != Physics)
    if (
      /\b(ai la|la ai|tac gia|nha van|nha tho|nha khoa hoc|nha toan hoc|nha vat ly|nha hoa hoc|nha sinh hoc|nha quan tri|nha quan ly|nha kinh te|nhac si|hoa si|danh tuong|vi vua|nhan vat nao)\b/.test(
        qNorm
      )
    ) {
      let personList = GENERAL_PERSON_DISTRACTORS;
      if (isManagementOrEconQ || /\b(nha quan tri|nha quan ly|nha kinh te)\b/.test(qNorm)) {
        personList = MANAGEMENT_PERSON_DISTRACTORS;
      } else if (/\b(nha van|nha tho|tac pham|bai tho|truyen ngan|tieu thuyet|van hoc)\b/.test(qNorm)) {
        personList = LITERATURE_PERSON_DISTRACTORS;
      } else if (/\b(vi vua|danh tuong|hoang de|trieu dai|khoi nghia|chien thang|lich su)\b/.test(qNorm)) {
        personList = HISTORY_PERSON_DISTRACTORS;
      } else if (/\b(nha toan hoc|toan hoc|tin hoc|thuat toan)\b/.test(qNorm) || opts.domain === "toan_tin") {
        personList = MATH_CS_PERSON_DISTRACTORS;
      } else if (/\b(nha vat ly|nha hoa hoc|vat ly|hoa hoc|dinh luat)\b/.test(qNorm) || opts.domain === "ly_hoa") {
        personList = PHYSICS_CHEM_PERSON_DISTRACTORS;
      } else if (/\b(nha sinh hoc|y hoc|bac hoc|sinh hoc)\b/.test(qNorm) || opts.domain === "sinh_dia") {
        personList = BIO_MED_PERSON_DISTRACTORS;
      } else if (/\b(nhac si|hoa si|am nhac|hoi hoa)\b/.test(qNorm) || opts.domain === "anh_nghe_thuat") {
        personList = ART_MUSIC_PERSON_DISTRACTORS;
      } else if (opts.domain === "van_su") {
        personList = HISTORY_PERSON_DISTRACTORS;
      }
      const picked = pickNonMatching(personList);
      if (picked) return picked;
    }

    // Strictly sub-typed Statistics / Regression / Quantitative metrics (prevents falling through to geography pools!)
    if (
      /\b(?:r-squared|r2|r bình phương|hệ số xác định|hồi quy|phương sai|độ lệch chuẩn|p-value|t-statistic|biến phụ thuộc|biến độc lập|sai số chuẩn)\b/iu.test(
        qLower
      )
    ) {
      const picked = pickNonMatching([
        "Hệ số góc β",
        "Phương sai tổng thể",
        "Độ lệch chuẩn",
        "Giá trị p-value",
        "Sai số chuẩn",
        "Hệ số tương quan r",
      ]);
      if (picked) return picked;
    }

    // Strictly sub-typed Geography queries (use Vietnamese accented forms so 'biến nào' != 'biển nào')
    if (/(?:^|[^\p{L}])(?:dòng sông|sông nào|con sông)(?:$|[^\p{L}])/iu.test(qLower)) {
      const picked = pickNonMatching(["Sông Hồng", "Sông Mê Kông", "Sông Đà", "Sông Mã", "Sông Hương", "Sông Nile", "Sông Amazon"]);
      if (picked) return picked;
    }
    if (/(?:^|[^\p{L}])(?:biển nào|đại dương nào|vùng biển nào)(?:$|[^\p{L}])/iu.test(qLower)) {
      const picked = pickNonMatching(["Thái Bình Dương", "Đại Tây Dương", "Ấn Độ Dương", "Biển Đông", "Địa Trung Hải"]);
      if (picked) return picked;
    }
    if (/\b(dinh nui|day nui|ngon nui)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Phan-xi-păng", "Trường Sơn", "Hoàng Liên Sơn", "Everest", "Ba Vì", "Ngọc Linh"]);
      if (picked) return picked;
    }
    if (/\b(thu do nao|thu do cua)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hà Nội", "Tokyo", "Paris", "London", "Washington D.C.", "Seoul", "Bangkok", "Bắc Kinh"]);
      if (picked) return picked;
    }
    if (/\b(quoc gia nao|nuoc nao|dat nuoc nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Việt Nam", "Nhật Bản", "Pháp", "Đức", "Hoa Kỳ", "Trung Quốc", "Hàn Quốc", "Thái Lan", "Ấn Độ"]);
      if (picked) return picked;
    }
    if (/\b(tinh nao|thanh pho nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hà Nội", "Đà Nẵng", "Huế", "Cần Thơ", "Hải Phòng", "Nghệ An", "Quảng Ninh", "Khánh Hòa"]);
      if (picked) return picked;
    }
    if (/\bchau luc nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Châu Á", "Châu Âu", "Châu Phi", "Châu Mỹ", "Châu Đại Dương"]);
      if (picked) return picked;
    }

    // Strictly sub-typed Science & History entity queries (use accented forms for 'khí nào' vs 'khi nào')
    if (
      /\b(nguyen to nao|nguyen to hoa hoc|kim loai nao)\b/.test(qNorm) ||
      /(?:^|[^\p{L}])(?:chất khí nào|khí nào)(?:$|[^\p{L}])/iu.test(qLower)
    ) {
      const picked = pickNonMatching(["Oxy", "Hydro", "Nitơ", "Cacbon", "Sắt", "Đồng", "Nhôm", "Natri", "Clo"]);
      if (picked) return picked;
    }
    if (/\b(don vi nao|don vi do)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Newton", "Joule", "Watt", "Volt", "Ampere", "Ohm", "Pascal", "Hertz"]);
      if (picked) return picked;
    }
    if (/\bhanh tinh nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Sao Thủy", "Sao Kim", "Trái Đất", "Sao Hỏa", "Sao Mộc", "Sao Thổ"]);
      if (picked) return picked;
    }
    if (/\bbao quan nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Ti thể", "Lục lạp", "Ribosome", "Nhân tế bào", "Bộ máy Golgi"]);
      if (picked) return picked;
    }
    if (!isManagementOrEconQ && /\btrieu dai\b/.test(qNorm)) {
      const picked = pickNonMatching(["Nhà Lý", "Nhà Trần", "Nhà Lê sơ", "Nhà Nguyễn", "Nhà Đinh", "Nhà Tiền Lê"]);
      if (picked) return picked;
    }
  }

  // 1. Fractions, Dates, Centuries, Numeric / Year answers (e.g. "1/2", "19/5", "Thế kỷ 19", "1975", "15%")
  if (opts.mode !== "vcnv") {
    const centuryMatch = /^th[ếê]\s*k[ỷỉ]\s*(\d+)$/i.exec(correct);
    if (centuryMatch) {
      const c = Number(centuryMatch[1]);
      if (Number.isFinite(c) && c >= 2 && c <= 25) {
        const cDeltas = rng() < 0.5 ? [-1, 1, -2, 2] : [1, -1, 2, -2];
        for (const d of cDeltas) {
          const cand = `Thế kỷ ${Math.max(1, c + d)}`;
          if (isAllowed(cand)) return cand;
        }
      }
    }

    const fracMatch = /^(-?\d+)\s*\/\s*(\d+)$/.exec(correct);
    if (fracMatch) {
      const n = Number(fracMatch[1]);
      const d = Number(fracMatch[2]);
      if (Number.isFinite(n) && Number.isFinite(d) && d > 0) {
        for (const cand of rng() < 0.5 ? [`${n}/${d + 1}`, `${n + 1}/${d}`, `${n}/${Math.max(1, d - 1)}`] : [`${n + 1}/${d}`, `${n}/${d + 1}`, `${Math.max(1, n - 1)}/${d}`]) {
          if (isAllowed(cand)) return cand;
        }
      }
    }

    const numMatch = /^(-?\d+(?:[.,]\d+)?)(.*)$/.exec(correct);
    if (numMatch) {
      const rawNum = numMatch[1].replace(",", ".");
      const unit = numMatch[2] || "";
      const val = Number(rawNum);
      if (Number.isFinite(val)) {
        const isYear = Number.isInteger(val) && val >= 1000 && val <= 2100;
        const deltas = isYear ? [-1, 1, -2, 2, -5, 5, -10] : [-1, 1, -2, 2, -3, 3, 5, -5];
        const start = Math.floor(rng() * deltas.length);
        for (let k = 0; k < deltas.length; k++) {
          const delta = deltas[(start + k) % deltas.length];
          const wrongVal = Number.isInteger(val)
            ? String(val + delta)
            : (val + delta * 0.5).toFixed(rawNum.split(".")[1]?.length ?? 1);
          const candidate = `${wrongVal}${unit}`.trim();
          if (isAllowed(candidate)) return candidate;
        }
      }
    }
  }

  // 2. Sequence / Ordering answers (e.g. "A-B-C-D", "BDAC", "1-3-2-4")
  if (opts.mode === "tangToc" || opts.mode === "oral") {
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

  // 3. VCNV: Prioritize topically close Vietnamese terms matching exact letter count (Δ = 0);
  // allow mild ±1–2 letter-count slips ONLY on high difficulty (hard / extreme).
  if (opts.mode === "vcnv") {
    const correctClean = cleanVcnvWord(correct);
    const targetLen = correctClean.length;
    const forbiddenClean = new Set<string>([correctClean]);
    for (const f of opts.forbiddenAnswers ?? []) {
      const cf = cleanVcnvWord(f);
      if (cf) forbiddenClean.add(cf);
    }

    const isManagementQ = /\b(quan ly|quan tri|lanh dao|doanh nghiep|chuc nang|co cau|bo may|phan cong|phan quyen|nhan su|muc tieu|dong luc|kiem soat|hoach dinh|kinh te|thi truong|khach hang)\b/.test(
      qNorm
    );
    const qTokens = new Set(
      qNorm
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 2)
    );

    const tagged = new Map<string, { raw: string; domainMatch: boolean; topicScore: number }>();
    const addCandidate = (raw: string, domainMatch: boolean, baseScore: number) => {
      const cleaned = cleanVcnvWord(raw);
      if (!cleaned || forbiddenClean.has(cleaned)) return;
      const candNorm = stripAccentsLower(raw);
      const candTokens = candNorm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
      let overlap = 0;
      for (const tok of candTokens) {
        if (qTokens.has(tok)) overlap += 1;
      }
      // Reward candidates belonging to the active topic & hint concepts without picking the prompt verbatim
      const score = baseScore + (domainMatch ? 45 : 0) + overlap * 16;
      const existing = tagged.get(cleaned);
      if (!existing || score > existing.topicScore) {
        tagged.set(cleaned, { raw: raw.trim().toUpperCase(), domainMatch, topicScore: score });
      }
    };

    if (isManagementQ) {
      for (const w of MANAGEMENT_VCNV_DISTRACTORS) addCandidate(w, true, 36);
    }
    const domainListMatchesTopic = !isManagementQ || opts.domain !== "hieu_biet_chung";
    for (const w of VCNV_DOMAIN_DISTRACTORS[opts.domain] ?? []) {
      addCandidate(w, domainListMatchesTopic, domainListMatchesTopic ? 24 : 2);
    }
    for (const w of FALLBACK_DOMAIN_DISTRACTORS[opts.domain] ?? []) {
      addCandidate(w, domainListMatchesTopic, domainListMatchesTopic ? 20 : 2);
    }
    for (const item of opts.pool ?? []) {
      const itemMgmtOk = !isManagementQ || item.domain !== "hieu_biet_chung";
      addCandidate(item.text, item.domain === opts.domain && itemMgmtOk, item.domain === opts.domain ? 18 : 4);
    }
    for (const dom of Object.keys(VCNV_DOMAIN_DISTRACTORS) as BotSubjectDomain[]) {
      if (dom === opts.domain) continue;
      for (const w of VCNV_DOMAIN_DISTRACTORS[dom]) {
        addCandidate(w, false, 2);
      }
    }

    const entries = Array.from(tagged.values()).map((entry) => ({
      ...entry,
      diffLen: Math.abs(cleanVcnvWord(entry.raw).length - targetLen),
    }));

    const pickRanked = (list: typeof entries): string | null => {
      if (list.length === 0) return null;
      const sorted = [...list].sort((a, b) => b.topicScore - a.topicScore);
      const topDomain = sorted.filter((e) => e.domainMatch);
      const basePool = topDomain.length >= 1 ? topDomain : sorted;
      const topScore = basePool[0].topicScore;
      const tightPool = basePool.filter((e) => e.topicScore >= topScore - 18).slice(0, 6);
      return tightPool[Math.floor(rng() * tightPool.length)].raw;
    };

    const exactLen = entries.filter((e) => e.diffLen === 0);
    const near1Len = entries.filter((e) => e.diffLen === 1);
    const near2Len = entries.filter((e) => e.diffLen === 2);
    const isHighDiff = opts.difficultyTier === "hard" || opts.difficultyTier === "extreme";

    if (isHighDiff) {
      const offCountChance = opts.difficultyTier === "extreme" ? 0.38 : 0.28;
      if (exactLen.length === 0 || (rng() < offCountChance && (near1Len.length > 0 || near2Len.length > 0))) {
        const useDiff2 = near2Len.length > 0 && (near1Len.length === 0 || rng() < 0.25);
        const pickedNear = pickRanked(useDiff2 ? near2Len : near1Len) ?? pickRanked(near1Len.length > 0 ? near1Len : near2Len);
        if (pickedNear) return pickedNear;
      }
      const pickedExact = pickRanked(exactLen);
      if (pickedExact) return pickedExact;
    } else {
      // Standard / Easy / Medium: strictly aim for EXACT letter count (Δ = 0)
      const pickedExact = pickRanked(exactLen);
      if (pickedExact) return pickedExact;
      // Fallback ±1 ONLY when zero exact-length candidates exist for an extraordinary word length
      const pickedNear = pickRanked(near1Len) ?? pickRanked(near2Len);
      if (pickedNear) return pickedNear;
    }
    return "";
  }

  // 4. Open-ended / unmatched questions:
  // - On steal/CHP (`forceConcreteGuess`), NEVER buzz and say "chưa nhớ" — always blurt a plausible domain guess.
  // - On Về Đích owner (`veDichOwnerMode`), contestants almost NEVER say "Bỏ qua": either hazard a domain guess (~65%)
  //   or think silently until timeout (`""`, ~35%).
  if (opts.mode === "oral") {
    if (opts.forceConcreteGuess || (opts.veDichOwnerMode && rng() < 0.65)) {
      const sameDomainPool = (opts.pool ?? [])
        .filter((p) => p.domain === opts.domain && p.text && isAllowed(p.text))
        .map((p) => p.text.trim())
        .filter((t) => t.length > 0 && t.length <= 45);
      if (sameDomainPool.length > 0) {
        return sameDomainPool[Math.floor(rng() * sameDomainPool.length)];
      }
      const fallbackList = (FALLBACK_DOMAIN_DISTRACTORS[opts.domain] ?? FALLBACK_DOMAIN_DISTRACTORS.hieu_biet_chung).filter(
        (c) => isAllowed(c)
      );
      if (fallbackList.length > 0) {
        return fallbackList[Math.floor(rng() * fallbackList.length)];
      }
    }
    if (opts.veDichOwnerMode) {
      return "";
    }
    return allowSkip ? skipPhrase() : hesitantBlankOral();
  }
  return "";
}

export interface TypedAnswerPlan {
  shouldSubmit: boolean;
  initialText: string;
  initialDelayMs: number;
  physicalTypingMs: number;
  revisedText?: string;
  revisedDelayMs?: number;
  willBeCorrect: boolean;
}

/**
 * Estimates real Vietnamese Telex + ASCII keystroke effort (base glyphs, NFD diacritics,
 * đ/Đ, word boundary spaces/hyphens, and special punctuation).
 */
export function estimateTypedKeystrokes(text: string): number {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return 0;
  const nfd = trimmed.normalize("NFD");
  const combiningMarks = (nfd.match(/[\u0300-\u036f]/g) || []).length;
  const đCount = (trimmed.match(/[đĐ]/g) || []).length;
  const wordGaps = (trimmed.match(/[\s-]+/g) || []).length;
  const specialPunct = (trimmed.match(/[%/.,:;()+]/g) || []).length;
  return Math.max(
    1,
    Math.round(trimmed.length + combiningMarks + đCount + wordGaps * 0.65 + specialPunct * 0.6)
  );
}

/**
 * Estimates personalized physical typing duration (ms) for an arbitrary answer string,
 * scaling both mean duration and inter-bot spread proportionally with character/keystroke effort.
 */
export function estimateTypingDurationMs(opts: {
  text: string;
  speed: number;
  composure: number;
  mode: "vcnv" | "tangToc";
  rng: () => number;
}): { keystrokes: number; cleanLen: number; isShortDirect: boolean; typingMs: number } {
  const trimmed = String(opts.text ?? "").trim();
  const cleanLen = trimmed.replace(/\s+/g, "").length;
  const keystrokes = estimateTypedKeystrokes(trimmed);
  const speedNorm = clamp(opts.speed / 100, 0, 1);
  const composureNorm = clamp(opts.composure / 100, 0, 1);
  const isShortDirect = keystrokes > 0 && keystrokes <= 5 && cleanLen <= 4;

  if (isShortDirect) {
    const quickMs = Math.round(360 + keystrokes * (88 - speedNorm * 26) + opts.rng() * 140);
    return { keystrokes, cleanLen, isShortDirect: true, typingMs: quickMs };
  }

  const msPerKey = 162 - speedNorm * 62 + (1 - composureNorm) * 14;
  const longScale = keystrokes >= 6 ? 1 + Math.min(0.65, (keystrokes - 5) * 0.032) : 1;
  const rhythmFactor = keystrokes >= 6 ? 0.84 + opts.rng() * 0.38 : 0.9 + opts.rng() * 0.22;
  const baseHandOverhead = opts.mode === "tangToc" ? 640 : 540;
  const typingMs = Math.round(baseHandOverhead + keystrokes * msPerKey * longScale * rhythmFactor);
  return { keystrokes, cleanLen, isShortDirect: false, typingMs };
}

/**
 * Ensures Bots submitting longer answers spread cleanly in time (lower tie probability &
 * clearer differentiation as character count grows), while allowing ultra-short (<= 4 char)
 * answers to stay tight and occasionally tie.
 */
export function allocateAntiClusterTypedTime(
  candidateMs: number,
  typedText: string,
  maxSubmitMs: number,
  occupiedMs: number[],
  rng: () => number = Math.random
): number {
  const charLen = cleanVcnvWord(typedText).length;
  const boundedMax = Math.max(500, maxSubmitMs);
  let cur = Math.round(clamp(candidateMs, 420, boundedMax));
  if (charLen <= 4 || occupiedMs.length === 0) {
    occupiedMs.push(cur);
    return cur;
  }

  const minGap = Math.min(1150, 140 + (charLen - 4) * 75);
  const jitter = Math.round(25 + rng() * Math.min(140, charLen * 12));
  for (let pass = 0; pass < 8; pass++) {
    const conflict = occupiedMs.find((t) => Math.abs(cur - t) < minGap);
    if (conflict === undefined) break;
    const pushedUp = conflict + minGap + jitter;
    if (pushedUp <= boundedMax) {
      cur = pushedUp;
    } else {
      cur = Math.max(420, conflict - minGap - jitter);
    }
  }
  occupiedMs.push(cur);
  return Math.round(clamp(cur, 420, boundedMax));
}

/**
 * Plans a Bot's typed submission for VCNV (15s) or Tăng Tốc (20s/30s/40s),
 * computing real Telex typing effort on the actual submitted string(s) in every typed round,
 * scaling inter-bot spread with character count, and modeling live revisions.
 */
export function planBotTypedAnswer(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  mode: "vcnv" | "tangToc";
  correctAnswer: string;
  domain: BotSubjectDomain;
  timerMs: number;
  questionText?: string;
  difficultyDelta?: number;
  difficulty?: QuestionDifficultyEstimate;
  /** Minimum delay before submitting when visual/video clues arrive progressively */
  minClueDelayMs?: number;
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  rng?: () => number;
}): TypedAnswerPlan {
  const rng = opts.rng ?? Math.random;
  const diff =
    opts.difficulty ??
    (opts.questionText
      ? estimateQuestionDifficulty({
          questionText: opts.questionText,
          correctAnswer: opts.correctAnswer,
          round: opts.mode === "tangToc" ? "tangToc" : "vcnv",
        })
      : undefined);
  const traits = extractQuestionTraits({
    questionText: opts.questionText,
    correctAnswer: opts.correctAnswer,
    round: opts.mode === "tangToc" ? "tangToc" : "vcnv",
    hasVisual: opts.mode === "vcnv",
  });
  const prob = computeCorrectProbability({
    profile: opts.profile,
    mentalEval: opts.mentalEval,
    domain: opts.domain,
    traits,
    difficultyDelta: opts.difficultyDelta,
    difficulty: diff,
    questionText: opts.questionText,
    correctAnswer: opts.correctAnswer,
  });

  const knowsAnswer = rng() < prob;
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const knowledgeNorm = clamp(opts.profile.knowledge / 100, 0, 1);
  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";
  const isSpeedStyle = style === "toc_do" || style === "but_pha";
  const isStyleAffinity =
    (style === "toc_do" && traits.isShortRecall) ||
    (style === "cau_kho" && (traits.isDeepComplex || traits.isCalculation)) ||
    (style === "truc_quan" && traits.isVisual);
  const maxUsableMs = Math.max(2500, opts.timerMs - 1100);

  const qNorm = stripAccentsLower(opts.questionText ?? "");
  const isCognitivePuzzle =
    /\b(mat ma|caesar|dich chuyen|dao nguoc|a1z26|ma tran|sap xep|loc the|quy luat|r-squared|hoi quy)\b/.test(
      qNorm
    );
  const isEasyDiff = diff?.tier === "trivial" || diff?.tier === "easy";
  const isHardDiff = diff?.tier === "hard" || diff?.tier === "extreme";
  const finalCorrect =
    opts.mode === "vcnv" ? opts.correctAnswer.toUpperCase() : opts.correctAnswer;

  // Decide the ACTUAL submitted string(s) BEFORE sizing physical typing effort so VCNV,
  // Tăng Tốc wrong guesses, and second-try revisions all reflect genuine keystroke work.
  let planShouldSubmit = true;
  let planWillBeCorrect = knowsAnswer;
  let initialText = finalCorrect;
  let revisedText: string | undefined;

  if (!knowsAnswer) {
    const baseBlank =
      isHardDiff && style !== "cau_kho"
        ? 0.36
        : 0.20 + (1 - opts.profile.boldness / 100) * 0.18;
    const blankChance =
      diff?.tier === "trivial"
        ? 0
        : diff?.tier === "easy"
        ? clamp(baseBlank + (diff?.blankChanceDelta ?? -0.28), 0, 0.02)
        : clamp(baseBlank + (diff?.blankChanceDelta ?? 0), 0.04, 0.78);
    if (rng() < blankChance) {
      planShouldSubmit = false;
      initialText = "";
    } else {
      const wrongText = generatePlausibleWrongAnswer({
        correctAnswer: opts.correctAnswer,
        domain: opts.domain,
        mode: opts.mode,
        questionText: opts.questionText,
        pool: opts.pool,
        difficultyTier: diff?.tier,
        rng,
      });
      if (!wrongText.trim()) {
        planShouldSubmit = false;
        initialText = "";
      } else if (
        opts.mentalEval.mental.mood === "nervous" &&
        opts.profile.knowledge >= 60 &&
        rng() < 0.14
      ) {
        initialText = finalCorrect;
        revisedText = wrongText;
      } else {
        initialText = wrongText;
      }
    }
  } else {
    const prelimCanRevise =
      opts.profile.speed >= 50 &&
      opts.profile.knowledge >= 55 &&
      rng() < 0.18;
    if (prelimCanRevise) {
      const draftWrong = generatePlausibleWrongAnswer({
        correctAnswer: opts.correctAnswer,
        domain: opts.domain,
        mode: opts.mode,
        questionText: opts.questionText,
        pool: opts.pool,
        difficultyTier: diff?.tier,
        rng,
      });
      if (draftWrong.trim()) {
        initialText = draftWrong;
        revisedText = finalCorrect;
      }
    }
  }

  const effortTarget = initialText || opts.correctAnswer;
  const typingProfile = estimateTypingDurationMs({
    text: effortTarget,
    speed: opts.profile.speed,
    composure: opts.profile.composure,
    mode: opts.mode,
    rng,
  });
  const cognitiveFloorMs = isCognitivePuzzle
    ? Math.round((opts.mode === "tangToc" ? 2450 : 1950) + (1 - knowledgeNorm * 0.45) * 1650)
    : 0;
  const isShortAnswer = typingProfile.isShortDirect && !isCognitivePuzzle;
  const minPhysicalTypingMs = isShortAnswer
    ? typingProfile.typingMs
    : Math.round(
        clamp(
          typingProfile.typingMs + cognitiveFloorMs,
          opts.mode === "tangToc" ? 1300 : 1150,
          Math.min(11000, maxUsableMs)
        )
      );
  // Extra spread scaled by character length so longer answers pull fast & cautious typists further apart
  const keystrokeSpreadMs = isShortAnswer
    ? 0
    : Math.round(
        Math.max(0, typingProfile.keystrokes - 4) * (95 + (1 - speedNorm) * 105) * (0.7 + rng() * 0.65)
      );

  const moodSnapBoost =
    opts.mentalEval.mental.mood === "hyped" || opts.mentalEval.mental.mood === "clutch"
      ? 0.1
      : opts.mentalEval.mental.mood === "nervous"
      ? -0.08
      : 0;
  const snapChance =
    diff?.tier === "extreme"
      ? 0
      : diff?.tier === "hard"
      ? clamp(0.03 + (style === "cau_kho" ? 0.05 : 0), 0, 0.08)
      : clamp(
          0.18 +
            speedNorm * 0.22 +
            knowledgeNorm * 0.18 +
            (isSpeedStyle ? 0.09 : 0) +
            (isStyleAffinity ? 0.11 : 0) +
            (isEasyDiff ? 0.24 : 0) +
            (isShortAnswer ? 0.14 : 0) +
            moodSnapBoost,
          0.06,
          0.78
        );
  const earlyChance = clamp(
    0.28 + speedNorm * 0.14 + (isEasyDiff ? 0.14 : 0) - (isHardDiff ? 0.16 : 0),
    0.08,
    0.55
  );
  const midChance = clamp(0.32 - (style === "toc_do" ? 0.04 : 0), 0.18, 0.36);

  const tierRoll = rng();
  const diffSpeed = diff?.speedMultiplier ?? 1.0;
  let baseDelayMs: number;
  if (tierRoll < snapChance) {
    baseDelayMs = isShortAnswer
      ? 620 + rng() * 240
      : minPhysicalTypingMs + Math.round(rng() * (450 + keystrokeSpreadMs * 0.45));
  } else if (tierRoll < snapChance + earlyChance) {
    const ratio = (opts.mode === "vcnv" ? 0.11 : 0.09) + rng() * 0.14 - speedNorm * 0.04;
    baseDelayMs = Math.max(
      minPhysicalTypingMs,
      opts.timerMs * Math.max(0.05, ratio) + typingProfile.typingMs * 0.5 + keystrokeSpreadMs * 0.55
    );
  } else if (tierRoll < snapChance + earlyChance + midChance) {
    const ratio = 0.26 + rng() * 0.22 - speedNorm * 0.06;
    baseDelayMs = Math.max(
      minPhysicalTypingMs,
      opts.timerMs * Math.max(0.18, ratio) + typingProfile.typingMs * 0.65 + keystrokeSpreadMs * 0.75
    );
  } else {
    const ratio = 0.48 + rng() * 0.26 + (isHardDiff ? 0.08 : 0) - speedNorm * 0.05;
    baseDelayMs = Math.max(
      minPhysicalTypingMs,
      opts.timerMs * clamp(ratio, 0.38, 0.82) + typingProfile.typingMs * 0.75 + keystrokeSpreadMs * 0.9
    );
  }

  const difficultyFloorMs =
    opts.timerMs >= 8000
      ? diff?.tier === "extreme"
        ? Math.min(Math.round(opts.timerMs * 0.34), Math.round(maxUsableMs * 0.65))
        : diff?.tier === "hard"
        ? Math.min(Math.round(opts.timerMs * 0.22), Math.round(maxUsableMs * 0.55))
        : 0
      : 0;
  const floorMs = Math.max(
    minPhysicalTypingMs,
    difficultyFloorMs,
    Math.min(opts.minClueDelayMs ?? 0, maxUsableMs)
  );
  const easyCeilingMs =
    isEasyDiff && knowsAnswer
      ? Math.min(
          maxUsableMs,
          Math.max(floorMs, Math.round(opts.timerMs * 0.48) + Math.round(Math.max(0, typingProfile.keystrokes - 5) * 140))
        )
      : maxUsableMs;
  const rawDelay = baseDelayMs * opts.mentalEval.delayMultiplier * diffSpeed;
  const initialDelayMs = Math.round(clamp(rawDelay, floorMs, easyCeilingMs));

  if (!planShouldSubmit) {
    return {
      shouldSubmit: false,
      initialText: "",
      initialDelayMs,
      physicalTypingMs: typingProfile.typingMs,
      willBeCorrect: false,
    };
  }

  if (revisedText) {
    const reviseTyping = estimateTypingDurationMs({
      text: revisedText,
      speed: opts.profile.speed,
      composure: opts.profile.composure,
      mode: opts.mode,
      rng,
    });
    const retypeBuffer = Math.round(650 + rng() * 900) + reviseTyping.typingMs;
    if (initialDelayMs + retypeBuffer < maxUsableMs) {
      return {
        shouldSubmit: true,
        initialText,
        initialDelayMs,
        physicalTypingMs: typingProfile.typingMs,
        revisedText,
        revisedDelayMs: Math.min(maxUsableMs, initialDelayMs + retypeBuffer),
        willBeCorrect: planWillBeCorrect,
      };
    }
    // Not enough clock left for a realistic second retype -> submit single direct attempt instead
    if (!planWillBeCorrect) {
      const singleWrongText = revisedText;
      return {
        shouldSubmit: true,
        initialText: singleWrongText,
        initialDelayMs,
        physicalTypingMs: reviseTyping.typingMs,
        willBeCorrect: false,
      };
    }
    return {
      shouldSubmit: true,
      initialText: finalCorrect,
      initialDelayMs,
      physicalTypingMs: reviseTyping.typingMs,
      willBeCorrect: true,
    };
  }

  return {
    shouldSubmit: true,
    initialText,
    initialDelayMs,
    physicalTypingMs: typingProfile.typingMs,
    willBeCorrect: planWillBeCorrect,
  };
}

export interface BuzzDecision {
  shouldBuzz: boolean;
  delayMs: number;
  willBeCorrect: boolean;
  spokenAnswer: string;
}

export interface RapidKhoiDongTiming {
  delayMs: number;
  /** Whether to let MC finish reading (or near-finish) before speaking */
  waitForMc: boolean;
  /** Whether the contestant pauses/hesitates ("Uhm... à...") */
  hesitant: boolean;
  /** Whether the contestant calls "Bỏ qua ạ!" to save global clock */
  quickSkip: boolean;
}

/**
 * Plans an organic, 3-tier probabilistic thinking rhythm for timed Khởi Động (O13-O21 60s solo & O22 shared):
 * - ~35% (familiar / strong domain / short question / hyped): snappy 700-1300ms (may cut in lightly while MC reads)
 * - ~45% (normal question): balanced 1300-2400ms (listens near-end of question, then replies)
 * - ~20% (tricky / weak domain / nervous): hesitant 2500-3800ms ("Uhm... à...") or calls "Bỏ qua ạ!"
 * When global clock drops under 15s, gently tightens rhythm & increases quick-skip on misses without becoming robotic.
 */
export function planRapidKhoiDongTiming(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  domain: BotSubjectDomain;
  isCorrect: boolean;
  questionLength?: number;
  remainingClockMs?: number;
  rng?: () => number;
}): RapidKhoiDongTiming {
  const rng = opts.rng ?? Math.random;
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";
  const isFastStyle = style === "toc_do" || style === "but_pha";
  const isDeepStyle = style === "cau_kho";
  const isShortQ = (opts.questionLength ?? 60) < 65;
  const lowClock = opts.remainingClockMs != null && opts.remainingClockMs > 0 && opts.remainingClockMs < 15000;

  // Dynamic relative tier weights (shift gently by playstyle, mood, and speed — snappy rapid-fire cadence)
  let fastWeight = 0.32 + speedNorm * 0.08 + (isFastStyle ? 0.12 : 0) + (isShortQ ? 0.08 : 0) + (opts.mentalEval.mental.mood === "hyped" ? 0.08 : 0) - (isDeepStyle && isShortQ ? 0.05 : 0);
  let slowWeight = 0.16 + (!opts.isCorrect ? 0.10 : 0) + (opts.mentalEval.mental.mood === "nervous" ? 0.08 : 0) - (isFastStyle ? 0.06 : 0);
  if (lowClock) {
    fastWeight += 0.12;
    slowWeight -= 0.06;
  }
  fastWeight = clamp(fastWeight, 0.16, isShortQ ? 0.64 : 0.54);
  slowWeight = clamp(slowWeight, 0.06, 0.38);

  const roll = rng();
  const clockFactor = lowClock ? 0.80 + rng() * 0.10 : 1.0;

  if (roll < fastWeight && opts.isCorrect) {
    // Tier 1: Snappy, confident (600-820ms), may cut in lightly before MC finishes
    const base = 600 + rng() * 220 - speedNorm * 40;
    return {
      delayMs: Math.round(clamp(base * opts.mentalEval.delayMultiplier * clockFactor, 600, 820)),
      waitForMc: false,
      hesitant: false,
      quickSkip: false,
    };
  }

  if (roll > 1 - slowWeight) {
    // Tier 3: Hesitant / thinking hard (1100-1750ms) or quick skip
    const skipChance = !opts.isCorrect ? (lowClock ? 0.65 : 0.48) : 0;
    const quickSkip = rng() < skipChance;
    const base = quickSkip ? 1100 + rng() * 350 : 1200 + rng() * 550;
    return {
      delayMs: Math.round(clamp(base * opts.mentalEval.delayMultiplier * clockFactor, 1100, 1750)),
      waitForMc: true,
      hesitant: !quickSkip,
      quickSkip,
    };
  }

  // Tier 2: Crisp balanced recall (1050-1320ms)
  const base = 1050 + rng() * 270 - speedNorm * 60;
  return {
    delayMs: Math.round(clamp(base * opts.mentalEval.delayMultiplier * clockFactor, 1050, 1320)),
    waitForMc: rng() < 0.35,
    hesitant: !opts.isCorrect && rng() < 0.25,
    quickSkip: !opts.isCorrect && lowClock && rng() < 0.3,
  };
}

export interface OpponentThreatSnapshot {
  seatId: number;
  score: number;
  playstyle?: BotPlaystyleId;
  knowledge?: number;
  strongDomains?: BotSubjectDomain[];
  weakDomain?: BotSubjectDomain | null;
  eligibleToAnswer: boolean;
}

/**
 * Plans a Bot's buzzer reaction for Khởi Động shared, Về Đích steal, or Câu Hỏi Phụ.
 * Uses Playstyle + Objective Question Traits + Top-1/Top-2 close-score tension:
 * - Creates dramatic Top-1/Top-2 steal battles when leaders are within striking distance,
 *   EXCEPT on calculation/quantitative questions where blind buzzing causes unfair numeric skew.
 * - Never bluff-buzzes when projected solve likelihood across contestants is too low.
 */
export function planBotBuzzDecision(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  correctAnswer: string;
  questionText?: string;
  domain: BotSubjectDomain;
  difficultyDelta?: number;
  difficulty?: QuestionDifficultyEstimate;
  maxWindowMs: number;
  isSteal?: boolean;
  questionPoints?: number;
  seatScore?: number;
  opponents?: OpponentThreatSnapshot[];
  passedDomains?: BotSubjectDomain[];
  /** Legacy fallback flag if opponents snapshot is omitted */
  isOpponentDominating?: boolean;
  /** Forward-looking match forecast */
  lookahead?: MatchLookaheadContext;
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  rng?: () => number;
}): BuzzDecision {
  const rng = opts.rng ?? Math.random;
  const diff =
    opts.difficulty ??
    (opts.questionText
      ? estimateQuestionDifficulty({
          questionText: opts.questionText,
          correctAnswer: opts.correctAnswer,
          round: opts.isSteal ? "veDich" : "khoiDong",
          points: opts.questionPoints,
        })
      : undefined);
  const traits = extractQuestionTraits({
    questionText: opts.questionText,
    correctAnswer: opts.correctAnswer,
    round: opts.isSteal ? "veDich" : "khoiDong",
    points: opts.questionPoints,
  });
  const prob = computeCorrectProbability({
    profile: opts.profile,
    mentalEval: opts.mentalEval,
    domain: opts.domain,
    traits,
    difficultyDelta: opts.difficultyDelta,
    difficulty: diff,
    questionText: opts.questionText,
    correctAnswer: opts.correctAnswer,
  });

  const knows = rng() < prob;
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";

  const qPts = opts.questionPoints ?? (opts.isSteal ? 20 : 10);
  const myScore = opts.seatScore ?? 0;
  const diffPenalty = opts.difficulty ? opts.difficulty.accuracyDelta : (opts.difficultyDelta ?? 0);

  let blockingChance = 0;
  let nobodyExpectedToKnow = false;

  if (opts.opponents && opts.opponents.length > 0) {
    const allScores = [myScore, ...opts.opponents.map((o) => o.score)].sort((a, b) => b - a);
    const top1Score = allScores[0] ?? myScore;
    const top2Score = allScores[1] ?? top1Score;

    let threatensTop1 = false;
    let threatensTop2 = false;
    let bestThreatKnowProb = 0;
    let maxOpponentKnowProb = 0;

    const isTightTopRace = top1Score - top2Score <= qPts && myScore >= top2Score - qPts;
    for (const opp of opts.opponents) {
      if (!opp.eligibleToAnswer) continue;
      const oppBase = typeof opp.knowledge === "number" ? opp.knowledge / 100 : 0.62;
      const oppStyleBonus =
        (opp.playstyle === "cau_kho" && (traits.isDeepComplex || traits.isCalculation)) ||
        (opp.playstyle === "toc_do" && traits.isShortRecall) ||
        (opp.playstyle === "truc_quan" && traits.isVisual)
          ? 0.12
          : 0;
      const estOppKnow = clamp(oppBase + oppStyleBonus + diffPenalty, 0.08, 0.92);
      if (estOppKnow > maxOpponentKnowProb) maxOpponentKnowProb = estOppKnow;

      const postScore = opp.score + qPts;
      const isCurrentlySoleLeader = opp.score === top1Score && opp.score > top2Score;
      const hitsTop1 = isCurrentlySoleLeader
        ? top1Score - top2Score <= qPts * 1.5 && (myScore >= top2Score - qPts || top1Score - myScore <= qPts * 2)
        : postScore >= top1Score && (postScore > myScore || myScore >= top1Score - qPts);
      const hitsTop2 =
        !hitsTop1 &&
        !isCurrentlySoleLeader &&
        postScore >= top2Score &&
        postScore > myScore &&
        (top2Score > 0 || postScore >= 20);

      if (hitsTop1 && estOppKnow >= 0.38) {
        threatensTop1 = true;
        bestThreatKnowProb = Math.max(bestThreatKnowProb, estOppKnow);
      } else if (hitsTop2 && estOppKnow >= (isTightTopRace ? 0.38 : 0.44)) {
        threatensTop2 = true;
        bestThreatKnowProb = Math.max(bestThreatKnowProb, estOppKnow);
      }
    }

    if (maxOpponentKnowProb < 0.38 || opts.difficulty?.tier === "extreme" && maxOpponentKnowProb < 0.42) {
      nobodyExpectedToKnow = true;
    }

    // Never blind-buzz on calculation/numeric questions (prevents unfair quantitative skew),
    // while weighing forward-looking risk: coasting leaders avoid `-pts/2` traps, while
    // Bots whose own Về Đích turn already finished fight harder on final steal windows!
    const look = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;
    const isFinalSharedSlice =
      !opts.isSteal &&
      opts.lookahead?.remainingSharedQuestions !== undefined &&
      opts.lookahead.remainingSharedQuestions <= 2;

    if (!nobodyExpectedToKnow && !traits.isCalculation) {
      const styleAggro = style === "but_pha" ? 0.08 : style === "toc_do" ? 0.03 : 0;
      const closeDramaBonus = isTightTopRace ? 0.06 : 0;
      if (look?.canCoastSafely) {
        // Safely clear of all future threats -> NEVER risk `-pts/2` on an unsure blind buzz!
        blockingChance = 0;
      } else {
        let urgencyFactor = 1.0;
        if (opts.isSteal && look) {
          if (!look.selfStillHasVeDichTurn) {
            // Own Về Đích turn is over: stealing is the LAST path forward
            urgencyFactor = 1.15 + look.strategicDepth * 0.25;
          } else if (qPts >= 30 && look.strategicDepth >= 0.6) {
            // Still have full own turn ahead: avoid recklessly burning -15đ on blind 30pt steals
            urgencyFactor = style === "but_pha" ? 0.72 : 0.48;
          }
        } else if (isFinalSharedSlice && look && myScore < top1Score && myScore >= top2Score - 15) {
          urgencyFactor = 1.25;
        }
        if (threatensTop1) {
          blockingChance = clamp(
            (0.14 + boldnessNorm * 0.16 + styleAggro + closeDramaBonus + (bestThreatKnowProb - 0.38) * 0.2) *
              urgencyFactor,
            0.05,
            0.46
          );
        } else if (threatensTop2) {
          blockingChance = clamp(
            (0.05 + boldnessNorm * 0.09 + styleAggro * 0.5 + closeDramaBonus) * urgencyFactor,
            0.02,
            0.22
          );
        }
      }
    }
  } else if (!traits.isCalculation) {
    const blockingBonus = opts.isOpponentDominating ? 0.14 + boldnessNorm * 0.16 : 0;
    const baseGamble = opts.isSteal ? 0.04 + boldnessNorm * 0.1 : 0.06 + boldnessNorm * 0.12;
    blockingChance = clamp(baseGamble + blockingBonus, 0.03, 0.4);
  }

  const shouldBuzz = knows || (!nobodyExpectedToKnow && blockingChance > 0 && rng() < blockingChance);

  // Natural 3-tier buzzer reflex distribution calibrated by question difficulty
  const rawFastTier = clamp(
    (knows ? 0.32 : 0.10) +
      speedNorm * 0.18 +
      (style === "toc_do" ? 0.14 : style === "but_pha" ? 0.08 : 0) +
      (opts.mentalEval.mental.mood === "hyped" ? 0.1 : 0) +
      (diff?.tier === "trivial" ? 0.12 : diff?.tier === "easy" ? 0.06 : 0),
    0.08,
    0.72
  );
  const fastTierChance =
    diff?.tier === "extreme"
      ? 0
      : diff?.tier === "hard"
      ? Math.min(rawFastTier, 0.04)
      : rawFastTier;
  const baseLateTier = clamp(
    (knows ? 0.14 : 0.38) +
      (opts.mentalEval.mental.mood === "nervous" ? 0.12 : 0) -
      speedNorm * 0.10 -
      (diff?.tier === "trivial" || diff?.tier === "easy" ? 0.08 : 0),
    0.05,
    0.55
  );
  const lateTierChance =
    diff?.tier === "extreme"
      ? Math.max(baseLateTier, 0.52)
      : diff?.tier === "hard"
      ? Math.max(baseLateTier, 0.36)
      : baseLateTier;

  const tierRoll = rng();
  let rawDelayMs: number;
  if (tierRoll < fastTierChance) {
    // Tier 1: Lightning reflex (100-350ms)
    rawDelayMs = 100 + rng() * 250;
  } else if (tierRoll > 1 - lateTierChance) {
    // Tier 3: Late / hesitant gamble (1300-2300ms)
    rawDelayMs = 1300 + rng() * 1000;
  } else {
    // Tier 2: Attentive normal buzz (450-1200ms)
    rawDelayMs = 450 + rng() * 750;
  }

  const delayMs = Math.round(
    clamp(
      rawDelayMs * opts.mentalEval.delayMultiplier * (diff?.speedMultiplier ?? 1.0),
      100,
      Math.max(350, opts.maxWindowMs - 220)
    )
  );

  const spokenAnswer = knows
    ? opts.correctAnswer
    : generatePlausibleWrongAnswer({
        correctAnswer: opts.correctAnswer,
        domain: opts.domain,
        mode: "oral",
        questionText: opts.questionText,
        pool: opts.pool,
        allowSkip: false,
        forceConcreteGuess: Boolean(opts.isSteal || opts.maxWindowMs >= 4500),
        rng,
      });

  const hasConcreteAnswer = Boolean(spokenAnswer && spokenAnswer.trim().length > 0);
  return {
    shouldBuzz: shouldBuzz && hasConcreteAnswer,
    delayMs,
    willBeCorrect: knows,
    spokenAnswer,
  };
}

export interface VisualClueAnalysis {
  /** Normalized 0..1 visual + textual evidence score */
  evidenceScore: number;
  /** Fraction of visual puzzle patches weighted by focal importance (center = 0.40, corners = 0.15 each) */
  patchWeight: number;
  /** True when the central focal patch (piece 4) is revealed */
  hasCenterFocus: boolean;
}

/**
 * Analyzes actual revealed visual puzzle patches (4 corners + central focal piece),
 * opened horizontal row clues, semantic overlap with the mystery keyword, and optional
 * real canvas pixel-patch clarity (edge/luminance variance inside revealed patches).
 */
export function analyzeVisualClueState(opts: {
  piecesRevealed?: boolean[];
  openedRowsCount: number;
  openedRowTexts?: string[];
  keyword?: string;
  /** Optional 0..1 real pixel-entropy clarity measured from the revealed image patches */
  patchClarity?: number;
}): VisualClueAnalysis {
  const pieces = opts.piecesRevealed ?? [];
  const cornerCount = [0, 1, 2, 3].filter((i) => Boolean(pieces[i])).length;
  const hasCenterFocus = Boolean(pieces[4]);
  // Center patch reveals the main subject (40% weight); each corner contributes 15%
  const patchWeight = clamp(cornerCount * 0.15 + (hasCenterFocus ? 0.4 : 0), 0, 1);

  const rowCoverage = clamp(opts.openedRowsCount / 4, 0, 1);

  // Semantic token/character overlap between opened row words and mystery keyword
  let semanticBoost = 0;
  if (opts.keyword && opts.openedRowTexts && opts.openedRowTexts.length > 0) {
    const kwNorm = stripAccentsLower(opts.keyword);
    const kwChars = new Set(kwNorm.replace(/\s+/g, "").split(""));
    let matchedChars = 0;
    const joinedRows = stripAccentsLower(opts.openedRowTexts.join(" "));
    kwChars.forEach((c) => {
      if (joinedRows.includes(c)) matchedChars += 1;
    });
    semanticBoost = kwChars.size > 0 ? clamp((matchedChars / kwChars.size) * 0.18, 0, 0.18) : 0;
  }

  // Real pixel-patch clarity adjusts how informative the revealed image patches actually are
  const clarityFactor =
    typeof opts.patchClarity === "number" && Number.isFinite(opts.patchClarity)
      ? 0.65 + clamp(opts.patchClarity, 0, 1) * 0.55
      : 1.0;

  const evidenceScore = clamp(
    patchWeight * 0.55 * clarityFactor + rowCoverage * 0.38 + semanticBoost,
    0,
    1
  );

  return { evidenceScore, patchWeight, hasCenterFocus };
}

export const VCNV_CORNER_LABELS: string[] = [
  "mảnh ghép số 1 ở góc trên bên trái",
  "mảnh ghép số 2 ở góc trên bên phải",
  "mảnh ghép số 3 ở góc dưới bên phải",
  "mảnh ghép số 4 ở góc dưới bên trái",
  "ô trung tâm của bức ảnh",
];

export interface VisualPatchAnalysis {
  clarity: number;
  cornerLabels: string[];
  visualClues: string[];
}

/**
 * Browser-side visual patch analyzer: draws the mystery image onto an offscreen canvas
 * and extracts both edge-density clarity AND concrete color/stroke cues strictly inside
 * the REVEALED patches (clockwise: 0=TL, 1=TR, 2=BR, 3=BL, 4=Center).
 */
export async function sampleImagePatchDetails(
  imageUrl?: string | null,
  piecesRevealed?: boolean[]
): Promise<VisualPatchAnalysis> {
  const pieces = piecesRevealed ?? [];
  const cornerLabels = VCNV_CORNER_LABELS.filter((_, idx) => Boolean(pieces[idx]));
  if (!pieces.some(Boolean)) {
    return { clarity: 0, cornerLabels: [], visualClues: [] };
  }
  if (typeof window === "undefined" || typeof document === "undefined" || !imageUrl) {
    return {
      clarity: 0.65,
      cornerLabels,
      visualClues: cornerLabels.map((lbl) => `${lbl} vừa mở với đường nét gợi ý đặc trưng`),
    };
  }

  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      const timer = setTimeout(() => resolve(null), 1500);
      el.onload = () => { clearTimeout(timer); resolve(el); };
      el.onerror = () => { clearTimeout(timer); resolve(null); };
      el.src = imageUrl;
    });
    if (!img || !img.width || !img.height) {
      return {
        clarity: 0.65,
        cornerLabels,
        visualClues: cornerLabels.map((lbl) => `${lbl} vừa mở với chi tiết trung tâm đáng chú ý`),
      };
    }

    const W = 160;
    const H = 90;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        clarity: 0.65,
        cornerLabels,
        visualClues: cornerLabels.map((lbl) => `${lbl} vừa mở với chi tiết đặc trưng`),
      };
    }
    ctx.drawImage(img, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;

    // 5 patch bounding boxes matching UI grid: 0=TL(#1), 1=TR(#2), 2=BR(#3), 3=BL(#4), 4=Center(#5)
    const cx0 = W * 0.25;
    const cy0 = H * 0.25;
    const cx1 = W * 0.75;
    const cy1 = H * 0.75;
    const centerCovered = !pieces[4];
    const boxes: Array<[number, number, number, number]> = [
      [0, 0, W / 2, H / 2],
      [W / 2, 0, W, H / 2],
      [W / 2, H / 2, W, H],
      [0, H / 2, W / 2, H],
      [cx0, cy0, cx1, cy1],
    ];

    let totalEdge = 0;
    let totalSamples = 0;
    const visualClues: string[] = [];

    boxes.forEach(([x0, y0, x1, y1], idx) => {
      if (!pieces[idx]) return;
      const sx0 = Math.floor(x0);
      const sy0 = Math.floor(y0);
      const sx1 = Math.floor(x1) - 1;
      const sy1 = Math.floor(y1) - 1;
      let patchEdgeH = 0;
      let patchEdgeV = 0;
      let patchSamples = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let warmAccent = 0;
      let coolAccent = 0;
      let brightPixels = 0;

      for (let y = sy0; y < sy1; y += 2) {
        for (let x = sx0; x < sx1; x += 2) {
          // Strictly exclude pixels hidden behind opaque covered Center Piece #5!
          if (idx < 4 && centerCovered && x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
            continue;
          }
          const i = (y * W + x) * 4;
          const iR = (y * W + (x + 1)) * 4;
          const iD = ((y + 1) * W + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const lumR = 0.299 * data[iR] + 0.587 * data[iR + 1] + 0.114 * data[iR + 2];
          const lumD = 0.299 * data[iD] + 0.587 * data[iD + 1] + 0.114 * data[iD + 2];
          const dx = Math.abs(lum - lumR);
          const dy = Math.abs(lum - lumD);
          totalEdge += dx;
          totalSamples += 1;
          patchEdgeH += dy;
          patchEdgeV += dx;
          patchSamples += 1;
          sumR += r;
          sumG += g;
          sumB += b;
          sumLum += lum;
          if (lum > 185) brightPixels += 1;
          if (r > b + 35 && (r > 150 || g > 130)) warmAccent += 1;
          if (b > r + 25 && b > 110) coolAccent += 1;
        }
      }

      if (patchSamples > 0) {
        const avgR = sumR / patchSamples;
        const avgG = sumG / patchSamples;
        const avgB = sumB / patchSamples;
        const avgLum = sumLum / patchSamples;
        const meanPatchEdge = (patchEdgeH + patchEdgeV) / (2 * patchSamples);

        let bgDesc = "mảng màu trung tính";
        if (avgLum < 72 && avgB > avgR + 15) bgDesc = "nền xanh đậm";
        else if (avgLum < 68) bgDesc = "nền tối tương phản cao";
        else if (avgLum > 190) bgDesc = "nền sáng rõ";
        else if (avgB > avgR + 25) bgDesc = "gam màu xanh dương";
        else if (avgG > avgR + 20 && avgG > avgB + 15) bgDesc = "gam màu xanh lá";
        else if (avgR > avgB + 35) bgDesc = "tông màu ấm nóng";

        const strokeDesc =
          warmAccent / patchSamples > 0.04
            ? "đường nét sáng màu vàng cam nổi bật"
            : brightPixels / patchSamples > 0.16 && avgLum < 120
            ? "các đường nét và ký hiệu sáng nổi bật"
            : patchEdgeV > patchEdgeH * 1.32 && meanPatchEdge > 10
            ? "các cột và đường thẳng đứng"
            : patchEdgeH > patchEdgeV * 1.32 && meanPatchEdge > 10
            ? "các dòng chữ và dải ngang"
            : meanPatchEdge > 14
            ? "các đường nét chi tiết và hình khối rõ"
            : coolAccent / patchSamples > 0.2
            ? "mảng hình khối sắc xanh"
            : "chi tiết hình ảnh gợi ý";

        const label = VCNV_CORNER_LABELS[idx] || `mảnh ghép số ${idx + 1}`;
        visualClues.push(`${label} với ${strokeDesc} trên ${bgDesc}`);
      }
    });

    if (totalSamples === 0) {
      return {
        clarity: 0.65,
        cornerLabels,
        visualClues: cornerLabels.map((lbl) => `${lbl} vừa lật mở`),
      };
    }
    const meanEdge = totalEdge / totalSamples;
    return {
      clarity: clamp((meanEdge - 4) / 28, 0.15, 1.0),
      cornerLabels,
      visualClues,
    };
  } catch {
    return {
      clarity: 0.65,
      cornerLabels,
      visualClues: cornerLabels.map((lbl) => `${lbl} vừa lật mở với chi tiết gợi ý`),
    };
  }
}

export async function sampleImagePatchClarity(
  imageUrl?: string | null,
  piecesRevealed?: boolean[]
): Promise<number> {
  const details = await sampleImagePatchDetails(imageUrl, piecesRevealed);
  return details.clarity;
}

/**
 * Decides if a Bot should press the CNV Bell during VCNV based on real visual patch analysis,
 * opened horizontal rows, knowledge, and boldness (not a blind random coin flip!).
 */
export function planBotCnvBell(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  keyword: string;
  openedRowsCount: number;
  piecesRevealedCount: number;
  piecesRevealed?: boolean[];
  openedRowTexts?: string[];
  /** Active horizontal row question text when a row question is on screen (even before its answer is revealed) */
  activeRowQuestionText?: string;
  /** Opened/known row hints for stronger domain & keyword closeness matching */
  rowHints?: string[];
  seatScore?: number;
  leaderScore?: number;
  /** All horizontal + center row answers (NEVER allowed as CNV guesses!) */
  allRowAnswers?: string[];
  /** Keywords already guessed & judged wrong by earlier contestants (NEVER repeat!) */
  excludedKeywords?: string[];
  patchClarity?: number;
  /** Forward-looking VCNV + match standings forecast */
  lookahead?: MatchLookaheadContext;
  rng?: () => number;
}): { shouldRing: boolean; delayMs: number; willBeCorrect: boolean; spokenKeyword: string } {
  const rng = opts.rng ?? Math.random;
  const pieces =
    opts.piecesRevealed ??
    Array.from({ length: 5 }, (_, i) => i < opts.piecesRevealedCount);
  const visual = analyzeVisualClueState({
    piecesRevealed: pieces,
    openedRowsCount: opts.openedRowsCount,
    openedRowTexts: opts.openedRowTexts,
    keyword: opts.keyword,
    patchClarity: opts.patchClarity,
  });

  const knowledgeNorm = clamp(opts.profile.knowledge / 100, 0, 1);
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";
  const activeQ = String(opts.activeRowQuestionText ?? "").trim();
  const hasAnyPiece = pieces.some(Boolean);

  let singleRowQuestionRiskMode = false;
  let singleRowStrongClue = false;
  let singleRowWillBeCorrect = false;
  let singleRowShouldRing = false;

  // Cannot analyze image when 0 pieces are revealed; allow ONLY ultra-rare gutsy CNV gamble
  // when 1 horizontal row question is currently shown (no revealed row answers or pieces yet)
  if (!hasAnyPiece && opts.openedRowsCount <= 0) {
    const scoreDeficit = (opts.leaderScore ?? 0) - (opts.seatScore ?? 0);
    const eligibleContext =
      activeQ.length >= 10 &&
      opts.mentalEval.mental.mood !== "nervous" &&
      (style === "but_pha" || opts.profile.boldness >= 78 || scoreDeficit >= 40);
    if (!eligibleContext) {
      return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
    }

    const qTokens = stripAccentsLower(activeQ)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);
    const kwTokens = stripAccentsLower(opts.keyword)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2);
    const matchedTokens = kwTokens.filter((kwTok) => qTokens.includes(kwTok)).length;
    singleRowStrongClue = kwTokens.length > 0 && matchedTokens >= 1;

    const riskProb = clamp(
      0.03 +
        (style === "but_pha" ? 0.015 : 0) +
        (scoreDeficit >= 60 ? 0.015 : 0) +
        (singleRowStrongClue ? 0.01 : 0) +
        Math.max(0, boldnessNorm - 0.7) * 0.04,
      0.03,
      0.07
    );
    singleRowShouldRing = rng() < riskProb;
    if (!singleRowShouldRing) {
      return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
    }
    singleRowQuestionRiskMode = true;
    const hitChance = singleRowStrongClue ? 0.14 + knowledgeNorm * 0.12 : 0.03;
    singleRowWillBeCorrect = rng() < hitChance;
  }

  // Require real visual/textual clue evidence before attempting CNV in normal mode
  if (!singleRowQuestionRiskMode && visual.evidenceScore < 0.12) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }

  // Solve probability driven strongly by actual visual patch coverage + knowledge
  const solveProb = clamp(
    visual.evidenceScore * (0.58 + knowledgeNorm * 0.55) +
      (visual.hasCenterFocus ? 0.14 : 0) +
      opts.mentalEval.accuracyDelta,
    0.05,
    0.96
  );

  // Higher-tier / bolder Bots can deduce from smaller patches; average Bots wait for higher visual evidence.
  // When 0 image pieces are open, require much stronger row evidence & sharply reduce early-ring odds.
  const zeroPiecePenalty = hasAnyPiece ? 0 : 0.22;
  const minEvidenceToRing = clamp(
    0.42 - boldnessNorm * 0.22 - knowledgeNorm * 0.12 + zeroPiecePenalty,
    0.14,
    0.68
  );
  if (!singleRowQuestionRiskMode && visual.evidenceScore < minEvidenceToRing) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }

  const vcnvLook = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;
  const vcnvRowsLeft = opts.lookahead?.vcnvRemainingRows ?? Math.max(0, 4 - opts.openedRowsCount);
  const cnvTierDropSoon =
    opts.lookahead?.vcnvCurrentCnvPoints != null &&
    opts.lookahead?.vcnvNextCnvPoints != null &&
    opts.lookahead.vcnvCurrentCnvPoints - opts.lookahead.vcnvNextCnvPoints >= 20;
  const isVcnvLeading =
    opts.seatScore != null && opts.leaderScore != null && opts.seatScore >= opts.leaderScore && opts.leaderScore > 0;
  // Smart VCNV preservation: leaders with remaining horizontal rows protect row-answering rights instead of gambling weak clues
  const leaderCautionScale =
    isVcnvLeading && vcnvRowsLeft >= 2 && visual.evidenceScore < 0.55
      ? Math.max(0.28, 1 - (vcnvLook?.strategicDepth ?? 0.5) * 0.72)
      : 1.0;
  // Trailing contenders look ahead to CNV milestone cliff (e.g. 60đ -> 40đ) and strike proactively
  const milestonePushBonus =
    !isVcnvLeading && cnvTierDropSoon && visual.evidenceScore >= 0.34
      ? 0.08 * (vcnvLook?.strategicDepth ?? 0.6)
      : 0;

  const ringProb = clamp(
    solveProb * (0.45 + visual.evidenceScore * 0.55) * (hasAnyPiece ? 1 : 0.30) * leaderCautionScale +
      milestonePushBonus,
    0.04,
    0.92
  );
  const shouldRing = singleRowQuestionRiskMode ? singleRowShouldRing : rng() < ringProb;

  if (!shouldRing) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }

  const willBeCorrect = singleRowQuestionRiskMode
    ? singleRowWillBeCorrect
    : rng() < clamp(solveProb + 0.14, 0.25, 0.97);
  const delayMs = singleRowQuestionRiskMode
    ? Math.round(clamp((2800 + rng() * 2800) * opts.mentalEval.delayMultiplier, 2200, 6800))
    : Math.round(clamp((1800 + rng() * 3200) * opts.mentalEval.delayMultiplier, 1200, 7200));
  const rowContextText = [activeQ, ...(opts.rowHints || []), ...(opts.openedRowTexts || [])].filter(Boolean).join(" ");
  const vcnvDomain = classifyQuestionDomain(undefined, rowContextText || opts.keyword);
  const cnvDifficultyTier: QuestionDifficultyTier =
    singleRowQuestionRiskMode || (opts.openedRowsCount === 0 && !hasAnyPiece)
      ? "extreme"
      : opts.openedRowsCount + (hasAnyPiece ? 1 : 0) <= 1 || visual.evidenceScore < 0.36
      ? "hard"
      : visual.evidenceScore < 0.65
      ? "medium"
      : "easy";

  // Build strict forbidden set: real CNV keyword + ALL horizontal/center row answers + previously tried wrong CNV guesses
  const forbiddenClean = new Set<string>([cleanVcnvWord(opts.keyword)]);
  for (const w of opts.openedRowTexts || []) {
    const c = cleanVcnvWord(w);
    if (c) forbiddenClean.add(c);
  }
  for (const w of opts.allRowAnswers || []) {
    const c = cleanVcnvWord(w);
    if (c) forbiddenClean.add(c);
  }
  for (const w of opts.excludedKeywords || []) {
    const c = cleanVcnvWord(w);
    if (c) forbiddenClean.add(c);
  }

  let wrongCnvKeyword = "";
  if (!willBeCorrect) {
    const forbiddenList = Array.from(forbiddenClean);
    for (let attempt = 0; attempt < 4; attempt++) {
      const candidate = generatePlausibleWrongAnswer({
        correctAnswer: opts.keyword,
        domain: vcnvDomain,
        mode: "vcnv",
        questionText: rowContextText,
        difficultyTier: cnvDifficultyTier,
        forbiddenAnswers: forbiddenList,
        rng,
      });
      const cleaned = cleanVcnvWord(candidate);
      if (cleaned && !forbiddenClean.has(cleaned)) {
        wrongCnvKeyword = candidate;
        break;
      }
    }
  }
  if (!willBeCorrect && !wrongCnvKeyword) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }
  const spokenKeyword = willBeCorrect ? opts.keyword.toUpperCase() : wrongCnvKeyword;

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
  runnerUpScore?: number;
  secondScore?: number;
  remainingTurnsAfterMe?: number;
  alreadyUsedHopeStar?: boolean;
  lookahead?: MatchLookaheadContext;
  rng?: () => number;
}): number[] {
  const rng = opts.rng ?? Math.random;
  const rs = resolveEffectiveVeDichRules(opts.rulesetId, opts.o22Quarter ?? 1);
  const look = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;
  const scoreGap = Math.max(0, opts.leaderScore - opts.seatScore);
  const leadOverRunnerUp =
    opts.runnerUpScore !== undefined && opts.seatScore >= opts.leaderScore
      ? Math.max(0, opts.seatScore - opts.runnerUpScore)
      : 0;
  const effectiveSecond = opts.secondScore ?? opts.runnerUpScore ?? opts.leaderScore;
  const isLateOrFinalTurn =
    opts.remainingTurnsAfterMe !== undefined && opts.remainingTurnsAfterMe <= 1;

  // Forward-looking check: an early-turn leader whose rivals STILL hold unplayed packages behind
  // cannot coast safely like a final-turn leader!
  const unplayedThreatsAhead =
    Boolean(look) &&
    opts.seatScore >= opts.leaderScore &&
    !look!.canCoastSafely &&
    look!.maxThreatBehindScore >= opts.seatScore - 15;

  let positionBias = 0;
  if (look?.canCoastSafely || (!unplayedThreatsAhead && leadOverRunnerUp >= 45)) {
    positionBias = -0.52;
  } else if (!unplayedThreatsAhead && leadOverRunnerUp >= 25) {
    positionBias = -0.28;
  } else if (unplayedThreatsAhead && (look?.strategicDepth ?? 0) >= 0.55) {
    positionBias = 0.14;
  } else if (scoreGap >= 65) {
    positionBias = 0.48;
  } else if (scoreGap >= 30) {
    positionBias = 0.22;
  }

  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";
  const aggression =
    (opts.profile.boldness / 100) * 0.45 +
    (opts.profile.knowledge / 100) * 0.25 +
    positionBias +
    (opts.mentalEval.mental.mood === "clutch" ? 0.12 : 0) -
    (opts.mentalEval.mental.mood === "nervous" ? 0.14 : 0);

  if (rs.selectionMode === "presetPackages" && rs.presetPackages) {
    const keys = Object.keys(rs.presetPackages).sort((a, b) => Number(a) - Number(b));
    const maxPkg = rs.presetPackages[keys[keys.length - 1]] ?? [20, 20, 30];
    const maxPkgTotal = Number(keys[keys.length - 1]) || maxPkg.reduce((a, b) => a + b, 0);
    const maxSingleQ = Math.max(...maxPkg, 20);
    const maxGainPossible = maxPkgTotal + (opts.alreadyUsedHopeStar ? 0 : maxSingleQ);
    const isPracticallyOutOfTop2 =
      isLateOrFinalTurn &&
      opts.seatScore + maxGainPossible < opts.leaderScore &&
      opts.seatScore + maxGainPossible < effectiveSecond - 10;

    if (isPracticallyOutOfTop2 && keys.length >= 2) {
      const r = rng();
      const boldThreshold = style === "cau_kho" || style === "but_pha" ? 0.62 : 0.78;
      if (r >= boldThreshold && rs.presetPackages[keys[keys.length - 1]]) {
        return [...rs.presetPackages[keys[keys.length - 1]]];
      }
      if (r >= 0.32 && rs.presetPackages[keys[Math.min(1, keys.length - 1)]]) {
        return [...rs.presetPackages[keys[Math.min(1, keys.length - 1)]]];
      }
      return [...(rs.presetPackages[keys[0]] ?? [10, 10, 20])];
    }

    if (unplayedThreatsAhead && keys.length >= 2 && rs.presetPackages[keys[Math.min(1, keys.length - 1)]]) {
      return [...rs.presetPackages[keys[Math.min(1, keys.length - 1)]]];
    }
    if ((look?.canCoastSafely || (!unplayedThreatsAhead && leadOverRunnerUp >= 45)) && rs.presetPackages[keys[0]]) {
      return [...rs.presetPackages[keys[0]]];
    }
    if (look?.fixedLeaderGap != null && keys.length >= 2) {
      // Leader already locked score: pick smallest safe package that covers the gap cleanly
      const needed = look.fixedLeaderGap + 5;
      const sufficientKey = keys.find((k) => Number(k) >= needed);
      if (sufficientKey && rs.presetPackages[sufficientKey]) {
        return [...rs.presetPackages[sufficientKey]];
      }
    }
    if (scoreGap >= 65 && rs.presetPackages[keys[keys.length - 1]]) {
      return [...rs.presetPackages[keys[keys.length - 1]]];
    }
    if (aggression >= 0.68 && rs.presetPackages[keys[keys.length - 1]]) {
      return [...rs.presetPackages[keys[keys.length - 1]]];
    }
    if (aggression >= 0.36 && rs.presetPackages[keys[Math.min(1, keys.length - 1)]]) {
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
  const maxGainPossible = count * high + (opts.alreadyUsedHopeStar ? 0 : high);
  const isPracticallyOutOfTop2 =
    isLateOrFinalTurn &&
    opts.seatScore + maxGainPossible < opts.leaderScore &&
    opts.seatScore + maxGainPossible < effectiveSecond - 10;

  if (isPracticallyOutOfTop2) {
    const desire =
      (opts.profile.boldness / 100) * 0.42 +
      (opts.profile.knowledge / 100) * 0.28 +
      (style === "cau_kho" ? 0.14 : style === "toc_do" ? -0.12 : 0) -
      (opts.mentalEval.mental.mood === "nervous" ? 0.15 : 0);
    const picked: number[] = [];
    for (let i = 0; i < count; i++) {
      const slotRoll = desire + (rng() - 0.5) * 0.52;
      if (slotRoll >= 0.68) picked.push(high);
      else if (slotRoll >= 0.34) picked.push(mid);
      else picked.push(low);
    }
    return picked;
  }

  // When leader ALREADY locked ceiling behind us, pick smallest low-risk combination covering the exact gap safely
  if (look?.fixedLeaderGap != null && look.fixedLeaderGap > 0 && count >= 2 && low < high) {
    const targetNeeded = look.fixedLeaderGap + 5;
    if (targetNeeded <= low * count) {
      return Array.from({ length: count }, () => low);
    }
    if (targetNeeded <= low * (count - 1) + high) {
      return [...Array.from({ length: count - 1 }, () => low), high];
    }
    if (targetNeeded <= low + high * (count - 1)) {
      return [low, ...Array.from({ length: count - 1 }, () => high)];
    }
  }

  if (scoreGap >= 65) {
    return Array.from({ length: count }, () => high);
  }
  if (look?.canCoastSafely || (!unplayedThreatsAhead && leadOverRunnerUp >= 45)) {
    return Array.from({ length: count }, () => low);
  }

  const picked: number[] = [];
  for (let i = 0; i < count; i++) {
    const roll = aggression + (rng() - 0.5) * 0.24;
    if (roll >= 0.66) picked.push(high);
    else if (roll >= 0.36) picked.push(mid);
    else picked.push(low);
  }
  return picked;
}

/**
 * Decides whether the Bot activates Ngôi Sao Hy Vọng on the current Về Đích question.
 * Evaluates rank, lead cushion vs chasing deficit, remaining turns/questions, point tier,
 * subject domain strength, and passed domains in the package/match.
 */
export function shouldBotUseHopeStar(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  qIdx: number;
  totalQuestions: number;
  questionPoints: number;
  domain?: BotSubjectDomain;
  traits?: QuestionTraits;
  alreadyUsed: boolean;
  seatScore: number;
  leaderScore: number;
  runnerUpScore?: number;
  remainingTurnsAfterMe?: number;
  passedDomains?: BotSubjectDomain[];
  difficulty?: QuestionDifficultyEstimate;
  lookahead?: MatchLookaheadContext;
  rng?: () => number;
}): boolean {
  if (opts.alreadyUsed) return false;
  const rng = opts.rng ?? Math.random;
  const look = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;
  const isLastQ = opts.qIdx >= opts.totalQuestions - 1;
  const remainingQs = Math.max(1, opts.totalQuestions - opts.qIdx);
  const gapToLeader = Math.max(0, opts.leaderScore - opts.seatScore);
  const leadOverRunnerUp =
    opts.runnerUpScore !== undefined && opts.seatScore >= opts.leaderScore
      ? Math.max(0, opts.seatScore - opts.runnerUpScore)
      : 0;
  const style: BotPlaystyleId = opts.profile.playstyle ?? "toan_dien";
  const diffTier = opts.difficulty?.tier;
  const isStyleIdeal =
    (style === "cau_kho" && (opts.questionPoints >= 30 || opts.traits?.isCalculation)) ||
    (style === "but_pha") ||
    (style === "toc_do" && (diffTier === "trivial" || diffTier === "easy" || opts.traits?.isShortRecall)) ||
    (style === "truc_quan" && Boolean(opts.traits?.isVisual));

  const earlyLeaderWithThreatsBehind =
    Boolean(look) &&
    opts.seatScore >= opts.leaderScore &&
    !look!.canCoastSafely &&
    look!.maxThreatBehindScore >= opts.seatScore + 25 &&
    look!.strategicDepth >= 0.55;

  // Comfortable Leader who genuinely outlasts unplayed rivals behind skips NSHV risk
  if (look?.canCoastSafely || (!earlyLeaderWithThreatsBehind && leadOverRunnerUp >= 35)) {
    if (!isStyleIdeal || diffTier === "hard" || diffTier === "extreme") return false;
    return rng() < (isLastQ ? 0.16 : 0.08);
  }

  let chance = 0.12 + (opts.profile.boldness / 100) * 0.28;
  if (style === "but_pha") chance += 0.16;
  else if (isStyleIdeal) chance += 0.20;
  if (diffTier === "trivial" || diffTier === "easy") chance += 0.14;
  if (diffTier === "extreme") chance -= style === "cau_kho" ? 0.06 : 0.20;

  if (opts.questionPoints >= 30) chance += 0.16;
  else if (opts.questionPoints >= 20 && remainingQs <= 2) chance += 0.08;

  // Forward-looking NSHV timing: early leader under future threat pushes to lock out rivals behind
  if (earlyLeaderWithThreatsBehind && (isStyleIdeal || diffTier === "easy" || opts.questionPoints >= 20)) {
    chance += 0.22;
  }

  // Exact winning-step check against finished leader ceiling
  if (look?.fixedLeaderGap != null && opts.questionPoints * 2 >= look.fixedLeaderGap && opts.questionPoints < look.fixedLeaderGap) {
    chance += 0.26 * look.strategicDepth;
  }

  // Preserve Hope Star past Q1 when Q1 is extreme/hard and later questions remain
  if (opts.qIdx === 0 && remainingQs >= 3 && (diffTier === "hard" || diffTier === "extreme") && (look?.strategicDepth ?? 0.5) >= 0.5) {
    chance *= 0.30;
  }

  // Positional urgency: larger chasing deficit or playing the anchor turn where no turn remains to recover
  if (gapToLeader >= 55) chance += 0.28;
  else if (gapToLeader >= 25) chance += 0.18;

  if ((opts.remainingTurnsAfterMe ?? 1) === 0 && gapToLeader > 0) {
    if (opts.questionPoints * 2 >= gapToLeader || isLastQ) {
      chance += 0.24;
    }
  }

  if (isLastQ && gapToLeader > 10) chance += 0.24;
  if (opts.mentalEval.mental.mood === "nervous") chance -= 0.15;

  return rng() < clamp(chance, 0.03, 0.92);
}
