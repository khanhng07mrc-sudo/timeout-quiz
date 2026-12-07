import type { OlympiaState, RoundId, RulesetId, O22Quarter } from "./types";
import { resolveEffectiveVeDichRules } from "./rulesets";
import { cleanVcnvWord, normalizeAnswer } from "./engine";
import { computeBotReadingDelayMs, filterVcnvMemoryWindow, normalizeBotSkillLevel } from "./bot-cognitive-tiering";

export type OlympiaRoundKey = RoundId;

export type QuestionEntityType =
  | "person"
  | "place"
  | "work"
  | "chemical"
  | "number"
  | "ratio"
  | "percent"
  | "year"
  | "century"
  | "general";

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

export interface BotPersonaProfile {
  tier: BotTierId;
  playstyle: BotPlaystyleId;
  secondaryPlaystyle?: BotPlaystyleId;
  knowledge: number;
  boldness: number;
  composure: number;
}

export interface BlindQuestionContext {
  questionText: string;
  visibleSubject?: string;
  round: OlympiaRoundKey;
  points?: number;
  vcnvTargetLength?: number | null;
  entityType?: QuestionEntityType;
  persona: BotPersonaProfile;
  mood?: BotMood;
  seatId: number;
  forbiddenAnswers?: string[];
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
}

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

export interface BotPlaystyleRoundProfile {
  khoiDong: number; // 1..5
  vcnv: number; // 1..5
  tangToc: number; // 1..5
  veDich: number; // 1..5
  decisionHint: string;
}

export const BOT_PLAYSTYLE_ROUND_PROFILE: Record<BotPlaystyleId, BotPlaystyleRoundProfile> = {
  toc_do: {
    khoiDong: 5,
    vcnv: 3,
    tangToc: 5,
    veDich: 3,
    decisionHint: "Bấm chuông & gõ đáp án rất sớm; hợp KĐ nhanh và Tăng tốc.",
  },
  cau_kho: {
    khoiDong: 3,
    vcnv: 4,
    tangToc: 3,
    veDich: 5,
    decisionHint: "Chắc nhịp câu dài/tính toán; mạnh ở gói Về đích 30–40đ & cướp điểm.",
  },
  truc_quan: {
    khoiDong: 3,
    vcnv: 5,
    tangToc: 5,
    veDich: 3,
    decisionHint: "Nhạy dữ kiện hình/video & ô chữ VCNV; lật CNV sớm khi đủ mảnh.",
  },
  but_pha: {
    khoiDong: 4,
    vcnv: 4,
    tangToc: 4,
    veDich: 5,
    decisionHint: "Dám đặt Ngôi sao hy vọng, cướp điểm mạnh khi bị dẫn hoặc cuối trận.",
  },
  toan_dien: {
    khoiDong: 4,
    vcnv: 4,
    tangToc: 4,
    veDich: 4,
    decisionHint: "Cân bằng 4 vòng thi, tâm lý vững và ít sụp chuỗi.",
  },
};

export type ContestantVoicePersonaId =
  | "auto"
  | "nam_tram_am"
  | "nam_sang_ro"
  | "nam_day_vang"
  | "nam_nhanh_sac"
  | "nu_thanh_sang"
  | "nu_trung_tinh"
  | "nu_mem_mai"
  | "nu_nang_dong";

export interface ContestantVoicePersonaSpec {
  id: Exclude<ContestantVoicePersonaId, "auto">;
  label: string;
  gender: "male" | "female";
  description: string;
  pitchMul: number;
  pitchDeltaPct: number;
  rateMul: number;
  warmthDb: number;
  presenceDb: number;
  brightnessDb: number;
  webPitch: number;
}

export const CONTESTANT_VOICE_PERSONAS: Record<
  Exclude<ContestantVoicePersonaId, "auto">,
  ContestantVoicePersonaSpec
> = {
  nam_tram_am: {
    id: "nam_tram_am",
    label: "Nam Trầm Ấm",
    gender: "male",
    description: "Chất giọng nam trung trầm, ấm, đĩnh đạc",
    pitchMul: 0.67,
    pitchDeltaPct: -8,
    rateMul: 0.96,
    warmthDb: 3.5,
    presenceDb: 1.5,
    brightnessDb: 0.5,
    webPitch: 0.80,
  },
  nam_sang_ro: {
    id: "nam_sang_ro",
    label: "Nam Sáng Rõ",
    gender: "male",
    description: "Giọng nam sáng, rõ chữ, mạch lạc",
    pitchMul: 0.77,
    pitchDeltaPct: 3,
    rateMul: 1.04,
    warmthDb: -1.5,
    presenceDb: 3.5,
    brightnessDb: 3.0,
    webPitch: 0.96,
  },
  nam_day_vang: {
    id: "nam_day_vang",
    label: "Nam Dày Vang",
    gender: "male",
    description: "Âm sắc nam dày, vang phòng thu",
    pitchMul: 0.70,
    pitchDeltaPct: -4,
    rateMul: 0.99,
    warmthDb: 2.5,
    presenceDb: 2.8,
    brightnessDb: 1.8,
    webPitch: 0.86,
  },
  nam_nhanh_sac: {
    id: "nam_nhanh_sac",
    label: "Nam Nhanh Sắc",
    gender: "male",
    description: "Giọng nam trẻ, sắc bén, giàu năng lượng",
    pitchMul: 0.82,
    pitchDeltaPct: 8,
    rateMul: 1.09,
    warmthDb: -2.0,
    presenceDb: 4.0,
    brightnessDb: 3.5,
    webPitch: 1.03,
  },
  nu_thanh_sang: {
    id: "nu_thanh_sang",
    label: "Nữ Thanh Sáng",
    gender: "female",
    description: "Giọng nữ cao thanh, vang sáng, nổi bật",
    pitchMul: 1.12,
    pitchDeltaPct: 8,
    rateMul: 1.05,
    warmthDb: -2.0,
    presenceDb: 3.2,
    brightnessDb: 3.8,
    webPitch: 1.24,
  },
  nu_trung_tinh: {
    id: "nu_trung_tinh",
    label: "Nữ Trung Tính",
    gender: "female",
    description: "Giọng nữ trung ấm áp, chuẩn mực, cân bằng",
    pitchMul: 0.97,
    pitchDeltaPct: -4,
    rateMul: 0.99,
    warmthDb: 2.2,
    presenceDb: 2.5,
    brightnessDb: 1.5,
    webPitch: 1.06,
  },
  nu_mem_mai: {
    id: "nu_mem_mai",
    label: "Nữ Mềm Mại",
    gender: "female",
    description: "Âm sắc nhẹ nhàng, mềm mại, điềm đạm",
    pitchMul: 1.03,
    pitchDeltaPct: 1,
    rateMul: 0.95,
    warmthDb: 3.0,
    presenceDb: 1.6,
    brightnessDb: 0.8,
    webPitch: 1.14,
  },
  nu_nang_dong: {
    id: "nu_nang_dong",
    label: "Nữ Năng Động",
    gender: "female",
    description: "Giọng nữ dứt khoát, nhanh nhạy, tự tin",
    pitchMul: 1.08,
    pitchDeltaPct: 5,
    rateMul: 1.10,
    warmthDb: -1.2,
    presenceDb: 3.8,
    brightnessDb: 3.2,
    webPitch: 1.19,
  },
};

export const CONTESTANT_VOICE_PERSONA_LIST: ContestantVoicePersonaSpec[] = Object.values(
  CONTESTANT_VOICE_PERSONAS
);

const MALE_PERSONA_ROTATION: Array<Exclude<ContestantVoicePersonaId, "auto">> = [
  "nam_tram_am",
  "nam_sang_ro",
  "nam_day_vang",
  "nam_nhanh_sac",
];

const FEMALE_PERSONA_ROTATION: Array<Exclude<ContestantVoicePersonaId, "auto">> = [
  "nu_thanh_sang",
  "nu_trung_tinh",
  "nu_mem_mai",
  "nu_nang_dong",
];

export function resolveContestantVoiceSpec(opts: {
  seatId?: number;
  gender?: "male" | "female";
  voicePersona?: ContestantVoicePersonaId;
  mood?: BotMood;
  rapidFire?: boolean;
  isExplanation?: boolean;
  confidence?: number;
  loudShout?: boolean;
}): {
  personaId: Exclude<ContestantVoicePersonaId, "auto">;
  role: "khanh_vy" | "ngoc_huy";
  rate: number;
  pitchStr: string;
  playbackRate: number;
  volumeBoost: number;
  webPitch: number;
  voiceProfile: {
    preset: string;
    pitchMul: number;
    warmthDb: number;
    presenceDb: number;
    brightnessDb: number;
  };
} {
  const seatIdx = Math.max(0, Math.floor(opts.seatId ?? 0));
  const preferredGender: "male" | "female" = opts.gender ?? (seatIdx % 2 === 0 ? "female" : "male");
  const pool = preferredGender === "female" ? FEMALE_PERSONA_ROTATION : MALE_PERSONA_ROTATION;
  const fallbackId = pool[(seatIdx + (seatIdx >= 4 ? 1 : 0)) % pool.length];
  const requested = opts.voicePersona && opts.voicePersona !== "auto" && opts.voicePersona in CONTESTANT_VOICE_PERSONAS
    ? (opts.voicePersona as Exclude<ContestantVoicePersonaId, "auto">)
    : fallbackId;
  const base = CONTESTANT_VOICE_PERSONAS[requested];

  // Subtle shift for seats >= 4 so 5..8 player lobbies remain distinct
  const secondRing = Math.floor(seatIdx / 4);
  const ringPitchBias = secondRing > 0 ? (seatIdx % 2 === 0 ? 0.03 : -0.03) : 0;
  const ringPctBias = secondRing > 0 ? (seatIdx % 2 === 0 ? 3 : -3) : 0;

  let moodRateDelta = 0;
  let moodPctDelta = 0;
  if (opts.mood === "nervous") {
    moodRateDelta = 0.03;
    moodPctDelta = 3;
  } else if (opts.mood === "hyped" || opts.mood === "clutch") {
    moodRateDelta = 0.05;
    moodPctDelta = 4;
  }

  const conf = typeof opts.confidence === "number" ? clamp(opts.confidence, 0, 1) : 0.65;
  const isLoud = Boolean(opts.loudShout || conf >= 0.82);
  const confPctDelta = isLoud ? 5 : conf < 0.45 ? -2 : 0;
  const confRateDelta = isLoud ? 0.04 : conf < 0.45 ? -0.04 : 0;

  const baseRate = base.rateMul + moodRateDelta + confRateDelta;
  const rate = clamp(
    opts.isExplanation ? baseRate + 0.28 : opts.rapidFire ? baseRate + 0.19 : baseRate,
    0.88,
    opts.isExplanation ? 1.52 : 1.38
  );
  const playbackRate = clamp(
    (opts.isExplanation ? 1.12 : opts.rapidFire ? 1.07 : 1.0) + (base.rateMul - 1.0) * 0.45,
    0.94,
    opts.isExplanation ? 1.24 : 1.18
  );
  const totalPct = Math.round(clamp(base.pitchDeltaPct + ringPctBias + moodPctDelta + confPctDelta, -18, 18));
  const pitchStr = `${totalPct >= 0 ? "+" : ""}${totalPct}%`;
  const pitchMul = clamp(base.pitchMul + ringPitchBias + (isLoud ? 0.025 : 0), 0.56, 1.35);
  const volumeBoost = isLoud ? 2.2 : conf < 0.45 ? 1.55 : 1.85;
  const webPitch = clamp(
    base.webPitch + (isLoud ? 0.08 : conf < 0.45 ? -0.04 : 0) + (opts.mood === "nervous" ? 0.04 : 0),
    0.7,
    1.45
  );

  return {
    personaId: base.id,
    role: base.gender === "female" ? "khanh_vy" : "ngoc_huy",
    rate: +rate.toFixed(2),
    pitchStr,
    playbackRate: +playbackRate.toFixed(2),
    volumeBoost,
    webPitch: +webPitch.toFixed(2),
    voiceProfile: {
      preset: `${base.id}${isLoud ? "_loud" : ""}`,
      pitchMul: +pitchMul.toFixed(3),
      warmthDb: base.warmthDb,
      presenceDb: isLoud ? Math.min(6, base.presenceDb + 1.5) : base.presenceDb,
      brightnessDb: isLoud ? Math.min(6, base.brightnessDb + 1.2) : base.brightnessDb,
    },
  };
}

export interface OlympiaBotProfile {
  seatId: number;
  enabled: boolean;
  tier: BotTierId;
  /** Primary playstyle tendency (blended with secondaryPlaystyle & live match state when adaptiveMode=true) */
  playstyle: BotPlaystyleId;
  /** Complementary secondary strategy tendency for hybrid behavior (never locked to a single rigid class) */
  secondaryPlaystyle?: BotPlaystyleId;
  /** When true (default), dynamically shifts tactical bias across leading/trailing states & round contexts */
  adaptiveMode?: boolean;
  /** 0..100 Nội lực kiến thức */
  knowledge: number;
  /** 0..100 Phản xạ & Thao tác */
  speed: number;
  /** 0..100 Tự tin & Quyết đoán (early CNV bell, steals, 80/30 packages, Hope Star, vocal power) */
  boldness: number;
  /** 0..100 Tinh thần & Bản lĩnh (resistance to NSHV/CHP/streak pressure) */
  composure: number;
  /** Optional deep vocal persona assignment ("auto" selects distinct voice by seat & gender) */
  voicePersona?: ContestantVoicePersonaId;
  /** Optional legacy fields retained solely for migrating persisted localStorage configs */
  strongDomains?: BotSubjectDomain[];
  weakDomain?: BotSubjectDomain | null;
}

const COMPLEMENTARY_SECONDARY_MAP: Record<BotPlaystyleId, BotPlaystyleId[]> = {
  toc_do: ["but_pha", "truc_quan", "toan_dien"],
  cau_kho: ["toan_dien", "truc_quan", "but_pha"],
  truc_quan: ["toc_do", "cau_kho", "toan_dien"],
  but_pha: ["cau_kho", "toc_do", "truc_quan"],
  toan_dien: ["cau_kho", "toc_do", "truc_quan"],
};

export function pickSecondaryPlaystyle(
  primary: BotPlaystyleId,
  seatId = 0,
  rng?: () => number
): BotPlaystyleId {
  const pool = COMPLEMENTARY_SECONDARY_MAP[primary] ?? ["toan_dien"];
  if (rng) return pool[Math.floor(rng() * pool.length) % pool.length];
  return pool[seatId % pool.length];
}

export function resolveEffectivePlaystyle(
  profile: OlympiaBotProfile,
  ctx?: {
    round?: OlympiaState["currentRound"];
    traits?: QuestionTraits;
    mood?: BotMood;
    isTrailing?: boolean;
    isLeading?: boolean;
  }
): BotPlaystyleId {
  const primary: BotPlaystyleId = profile.playstyle ?? "toan_dien";
  if (profile.adaptiveMode === false) return primary;
  const secondary = profile.secondaryPlaystyle ?? pickSecondaryPlaystyle(primary, profile.seatId);

  if (ctx?.mood === "clutch") {
    if (primary === "but_pha" || secondary === "but_pha") return "but_pha";
  }
  if (ctx?.isLeading && profile.composure >= 60 && primary === "but_pha") {
    return secondary;
  }
  if (ctx?.round === "vcnv" || ctx?.traits?.isVisual) {
    if (secondary === "truc_quan") return "truc_quan";
  }
  if (ctx?.traits?.isDeepComplex || ctx?.traits?.isCalculation) {
    if (secondary === "cau_kho") return "cau_kho";
  }
  if (ctx?.round === "tangToc" || ctx?.traits?.isShortRecall) {
    if (secondary === "toc_do") return "toc_do";
  }
  return primary;
}

export function computeBotRoundRatings(profile: OlympiaBotProfile): {
  khoiDong: number;
  vcnv: number;
  tangToc: number;
  veDich: number;
  summary: string;
} {
  const primary = profile.playstyle ?? "toan_dien";
  const secondary = profile.secondaryPlaystyle ?? pickSecondaryPlaystyle(primary, profile.seatId);
  const pProf = BOT_PLAYSTYLE_ROUND_PROFILE[primary];
  const sProf = BOT_PLAYSTYLE_ROUND_PROFILE[secondary];
  const adaptiveBonus = profile.adaptiveMode === false ? 0 : 4;
  const blend = (a: number, b: number) => ((a * 0.68 + b * 0.32) / 5) * 28;

  const khoiDong = Math.round(
    clamp(profile.speed * 0.42 + profile.knowledge * 0.34 + profile.boldness * 0.1 + blend(pProf.khoiDong, sProf.khoiDong) - 6 + adaptiveBonus, 18, 99)
  );
  const vcnv = Math.round(
    clamp(profile.knowledge * 0.36 + profile.boldness * 0.24 + profile.speed * 0.16 + blend(pProf.vcnv, sProf.vcnv) - 4 + adaptiveBonus, 18, 99)
  );
  const tangToc = Math.round(
    clamp(profile.speed * 0.46 + profile.knowledge * 0.3 + profile.composure * 0.1 + blend(pProf.tangToc, sProf.tangToc) - 5 + adaptiveBonus, 18, 99)
  );
  const veDich = Math.round(
    clamp(profile.knowledge * 0.4 + profile.composure * 0.26 + profile.boldness * 0.14 + blend(pProf.veDich, sProf.veDich) - 5 + adaptiveBonus, 18, 99)
  );

  const summary =
    profile.adaptiveMode === false
      ? `Thiên hướng chính ${BOT_PLAYSTYLE_META[primary].label}`
      : `Pha trộn ${BOT_PLAYSTYLE_META[primary].shortLabel} + ${BOT_PLAYSTYLE_META[secondary].shortLabel} (tự biến thiên theo thế trận)`;
  return { khoiDong, vcnv, tangToc, veDich, summary };
}

export function rerollAdaptiveBotStrategy(
  profile: OlympiaBotProfile,
  rng: () => number = Math.random
): OlympiaBotProfile {
  const styles = BOT_PLAYSTYLE_LIST;
  const primary = styles[Math.floor(rng() * styles.length) % styles.length];
  const secondary = pickSecondaryPlaystyle(primary, profile.seatId, rng);
  return {
    ...profile,
    playstyle: primary,
    secondaryPlaystyle: secondary,
    adaptiveMode: true,
  };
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
  const resolvedPrimary = playstyle ?? arch.playstyle;
  const preset = BOT_TIER_PRESETS[resolvedTier];
  return {
    seatId,
    enabled,
    tier: resolvedTier,
    playstyle: resolvedPrimary,
    secondaryPlaystyle: pickSecondaryPlaystyle(resolvedPrimary, seatId),
    adaptiveMode: true,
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
    /\b(the thao|ban sung|van dong vien|vdv|xa thu|cau thu|tay vot|ky luc gia|huan luyen vien|olympic|sea games|world cup|huy chuong|dien kinh|boi loi|bong da|cau long|cu ta|vo thuat|the duc dung cu|giai dau)\b/.test(
      raw
    )
  ) {
    return "hieu_biet_chung";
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
  const cleanSubj = stripAccentsLower(subject ?? "");
  const cleanQ = stripAccentsLower(questionText ?? "");

  // Specialized bank taxonomy mappings (MRC FTU, Quản lý học, Đấu thầu Bác Ái)
  if (cleanSubj) {
    if (/(thong ke|du lieu|kinh te so|xac suat)/.test(cleanSubj)) return "toan_tin";
    if (/(ky thuat thuy dien|nang luong|an toan - moi truong)/.test(cleanSubj)) return "ly_hoa";
    if (/(tieng anh|am thanh)/.test(cleanSubj)) return "anh_nghe_thuat";
    if (
      /(nghien cuu|marketing|hanh vi|thuong hieu|chien luoc|kinh te|thi truong|thuong mai dien tu|mrc|quan ly|ke hoach|to chuc|lanh dao|kiem soat|ra quyet dinh|phap ly|hop dong)/.test(
        cleanSubj
      )
    ) {
      return "hieu_biet_chung";
    }
  }

  // Strong management/economics/business content always overrides stale/wrong 'Sử'/'Văn' tags
  if (
    /\b(quan ly|quan tri|lanh dao|nha quan ly|nhan vien|nhan su|doanh nghiep|kinh te|marketing|thi truong|tai chinh|ke toan|ngan sach|khach hang)\b/.test(
      cleanQ
    )
  ) {
    return "hieu_biet_chung";
  }
  const fromSubject = matchDomainFromText(cleanSubj);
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
  if (ctx.round === "veDich") pressure += ctx.isHopeStar || ctx.isStealAttempt ? 0.22 : 0.12;
  if (ctx.round === "tangToc") pressure += 0.12;
  if (ctx.isHopeStar) pressure += 0.35;
  if (ctx.isCauHoiPhu) pressure += 0.42;
  if (ctx.isStealAttempt) pressure += 0.18;
  if (scoreGap >= 30 && ctx.round === "veDich") pressure += ctx.isHopeStar || ctx.isStealAttempt ? 0.18 : 0.11;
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
    const maxNervousPenalty =
      ctx.round === "veDich" && !ctx.isHopeStar && !ctx.isStealAttempt && !ctx.isCauHoiPhu
        ? 0.11
        : 0.22;
    accuracyDelta = -clamp(penalty, 0.04, maxNervousPenalty);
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
function difficultyEstimateFromTier(tier: QuestionDifficultyTier): QuestionDifficultyEstimate {
  if (tier === "trivial") {
    return {
      tier: "trivial",
      accuracyDelta: 0.36,
      minAccuracyFloor: 0.99,
      speedMultiplier: 0.56,
      blankChanceDelta: -0.45,
    };
  }
  if (tier === "easy") {
    return {
      tier: "easy",
      accuracyDelta: 0.16,
      minAccuracyFloor: 0.85,
      speedMultiplier: 0.76,
      blankChanceDelta: -0.25,
    };
  }
  if (tier === "extreme") {
    return {
      tier: "extreme",
      accuracyDelta: -0.35,
      minAccuracyFloor: 0.04,
      speedMultiplier: 1.52,
      blankChanceDelta: 0.24,
    };
  }
  if (tier === "hard") {
    return {
      tier: "hard",
      accuracyDelta: -0.22,
      minAccuracyFloor: 0.05,
      speedMultiplier: 1.34,
      blankChanceDelta: 0.14,
    };
  }
  return {
    tier: "medium",
    accuracyDelta: -0.04,
    minAccuracyFloor: 0.05,
    speedMultiplier: 1.0,
    blankChanceDelta: 0,
  };
}

export function estimateQuestionDifficulty(opts: {
  questionText?: string | null;
  correctAnswer?: string | null;
  round?: OlympiaState["currentRound"];
  points?: number;
  qIdx?: number;
  hasVideo?: boolean;
  overrideTier?: QuestionDifficultyTier;
}): QuestionDifficultyEstimate {
  if (opts.overrideTier) {
    return difficultyEstimateFromTier(opts.overrideTier);
  }
  const qRaw = String(opts.questionText ?? "").trim();
  const aRaw = String(opts.correctAnswer ?? "").trim();
  const qNorm = stripAccentsLower(qRaw);
  const qLen = qRaw.length;
  const aWords = aRaw.split(/\s+/).filter(Boolean).length;

  // Score starts at 0 (medium). Negative = easier, positive = harder.
  let score = 0;

  // 1. Trivial elementary math / ratios / chart basics / universal school facts
  const isSimpleArithmetic =
    /\b\d{1,3}\s*[+\-x*÷:]\s*\d{1,3}\b/.test(qRaw) && qLen < 95;
  const isElementaryFact =
    /\b(so nguyen to chan duy nhat|tong ba goc|thu do cua viet nam|bao nhieu cau thu|past tense|ky hieu hoa hoc cua nuoc|cong thuc hoa hoc cua nuoc|mat troi moc|bao nhieu ngay|bao nhieu thang|bao nhieu phut|bao nhieu giay|nhiet do soi cua nuoc|mau co viet nam|hinh vuong co may canh|tam giac co may canh|ti le phan tram|tong ti le|bieu do hinh tron|bieu do tron|bieu do cot|bieu do mien|bieu do duong|don vi do|goc vuong|chu vi hinh|dien tich hinh)\b/.test(
      qNorm
    );
  const isDirectConceptRecall =
    qLen > 0 &&
    qLen <= 125 &&
    aWords <= 5 &&
    /\b(bieu thi|the hien gi|la gi|goi la gi|co nghia la|viet tat cua|don vi la|dung de lam gi)\b/.test(qNorm);
  if (isSimpleArithmetic || isElementaryFact) {
    score -= 3.2;
  } else if (isDirectConceptRecall) {
    score -= 1.35;
  }

  // 2. Question length & clause complexity
  if (qLen > 0 && qLen <= 52 && aWords <= 2) score -= 1.4;
  else if (qLen > 0 && qLen <= 85 && aWords <= 3) score -= 0.55;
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

  // 4. Round & point-value signals (never let elementary facts inflate into hard/extreme!)
  const baseEasyCap = isSimpleArithmetic || isElementaryFact;
  if (opts.round === "veDich" && typeof opts.points === "number" && !baseEasyCap) {
    if (opts.points <= 10) score -= 0.8;
    else if (opts.points === 30) score += 1.5;
    else if (opts.points >= 40) score += 2.4;
  }
  if (opts.round === "tangToc" && !baseEasyCap) {
    if (opts.qIdx === 0) score -= 0.7;
    else if (opts.qIdx === 2) score += 1.35;
    else if (opts.qIdx === 3 || opts.hasVideo) score += 2.65;
  }
  if (opts.round === "cauHoiPhu" && !baseEasyCap) {
    score += 0.9;
  }

  if (score <= -2.2) return difficultyEstimateFromTier("trivial");
  if (score <= -0.8) return difficultyEstimateFromTier("easy");
  if (score >= 2.5) return difficultyEstimateFromTier("extreme");
  if (score >= 1.2) return difficultyEstimateFromTier("hard");
  return difficultyEstimateFromTier("medium");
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
  const qLower = qRaw.toLowerCase();
  const hasQuantKeyword =
    /(?:^|[^\p{L}])(?:tính(?!\s*(?:chất|cách|năng|hình|chính|bền|ổn|dân|thời|hiệu|khả))|bao nhiêu|giá trị(?:\s+(?:của|lớn nhất|nhỏ nhất|biểu thức|bằng))|t[ỉỷ]\s*lệ|phần trăm|giải phương trình|nghiệm của phương trình|tích phân|đạo hàm|xác suất|diện tích|chu vi|thể tích|vận tốc|gia tốc|nhiệt lượng|khối lượng|số mol|nồng độ|hiệu điện thế|công suất|chiều cao|chiều dài|tổng số|hiệu số|tích số|trung bình cộng)(?:$|[^\p{L}])/iu.test(
      qLower
    );
  const hasPersonOrNameQuery =
    /\b(mang ten|nha toan hoc|nha vat ly|nha hoa hoc|nha khoa hoc|ai la|tac gia)\b/.test(qNorm);
  const hasUnitOrNumericAns =
    /^-?\d+(?:[.,]\d+)?\s*(?:%|mol|g|kg|km|m|cm|mm|s|phut|gio|do|w|v|a|j|n|pa|hz)?$/i.test(aRaw) &&
    !/^(?:1[0-9]{3}|20[0-3][0-9])$/.test(aRaw);

  const isCalculation = Boolean(
    hasArithmeticExpr || hasUnitOrNumericAns || (hasQuantKeyword && !hasPersonOrNameQuery)
  );
  const isShortRecall =
    qLen > 0 && qLen <= 75 && (aCleanLen === 0 || aCleanLen <= 10) && !isCalculation;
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

/**
 * Strictly Answer-Blind difficulty estimator (never accepts correctAnswer/acceptedAnswers/keyword/explanation).
 */
export function estimateBlindQuestionDifficulty(
  ctx: Pick<BlindQuestionContext, "questionText" | "round" | "points"> & {
    qIdx?: number;
    hasVideo?: boolean;
    overrideTier?: QuestionDifficultyTier;
  }
): QuestionDifficultyEstimate {
  return estimateQuestionDifficulty({
    questionText: ctx.questionText,
    round: ctx.round,
    points: ctx.points,
    qIdx: ctx.qIdx,
    hasVideo: ctx.hasVideo,
    overrideTier: ctx.overrideTier,
  });
}

/**
 * Strictly Answer-Blind question trait extractor (never accepts correctAnswer/acceptedAnswers/keyword/explanation).
 */
export function extractBlindQuestionTraits(
  ctx: Pick<BlindQuestionContext, "questionText" | "round" | "points"> & {
    hasVisual?: boolean;
    hasVideo?: boolean;
  }
): QuestionTraits {
  return extractQuestionTraits({
    questionText: ctx.questionText,
    round: ctx.round,
    points: ctx.points,
    hasVisual: ctx.hasVisual,
    hasVideo: ctx.hasVideo,
  });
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
  /** Optional random generator for live focus/form fluctuation */
  rng?: () => number;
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
  /** Lowest single-question point value available in the active ruleset's Về Đích (e.g., 10 in O13-O19, 20 in O20-O27) */
  minQuestionPoints: number;
  /** Highest single-question point value available in the active ruleset's Về Đích (e.g., 30) */
  maxQuestionPoints: number;
  /** Minimum total Về Đích package points possible in this ruleset */
  minPackagePoints: number;
  /** Maximum total Về Đích package points possible in this ruleset (excluding NSHV) */
  maxPackagePoints: number;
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

  const rs = resolveEffectiveVeDichRules(ctx?.rulesetId ?? "O26", ctx?.o22Quarter ?? 1);
  const minQuestionPoints = Math.min(...rs.pointOptions, 20);
  const maxQuestionPoints = Math.max(...rs.pointOptions, 30);
  const qsPerSeat = rs.questionsPerSeat;
  const minPackagePoints =
    rs.selectionMode === "presetPackages" && rs.presetPackages
      ? (() => {
          const keys = Object.keys(rs.presetPackages).sort((a, b) => Number(a) - Number(b));
          return Number(keys[0] || minQuestionPoints * qsPerSeat);
        })()
      : minQuestionPoints * qsPerSeat;
  const maxPackagePoints =
    rs.selectionMode === "presetPackages" && rs.presetPackages
      ? (() => {
          const keys = Object.keys(rs.presetPackages).sort((a, b) => Number(a) - Number(b));
          return Number(keys[keys.length - 1] || maxQuestionPoints * qsPerSeat);
        })()
      : maxQuestionPoints * qsPerSeat;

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
      minQuestionPoints,
      maxQuestionPoints,
      minPackagePoints,
      maxPackagePoints,
    };
  }

  const maxQ = maxQuestionPoints;
  const typicalHighPkg = maxPackagePoints;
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
    minQuestionPoints,
    maxQuestionPoints,
    minPackagePoints,
    maxPackagePoints,
  };
}

/**
 * Relative seat x question affinity ("câu tủ" vs personal blind spot) so two bots with identical stats
 * naturally perform differently on the same topic without fixed uniform coefficients.
 */
function computeSeatQuestionAffinity(
  seatId: number,
  domain: BotSubjectDomain | undefined,
  questionText?: string
): number {
  const seed = `${seatId}:${domain ?? "general"}:${(questionText ?? "").slice(0, 64)}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const norm = ((hash >>> 0) % 1000) / 1000; // 0..0.999
  return (norm - 0.48) * 0.14; // ~ -0.067 .. +0.073
}

/**
 * Computes relative probability (0.04..0.99) that the Bot recalls or deduces the correct answer.
 * Treats coefficients strictly as relative situational pressures interacting dynamically:
 * playstyle x question traits, seat-topic affinity ("câu tủ"/blind spot), stage psychology,
 * 5s steal pressure, wrong-answer interference, and momentary focus variance.
 */
export function computeCorrectProbability({
  profile,
  mentalEval,
  domain,
  traits,
  difficultyDelta = 0,
  difficulty,
  questionText,
  correctAnswer,
  heardWrongAnswers,
  isStealAttempt,
  rng,
}: AccuracyInput): number {
  let p = clamp(profile.knowledge / 100, 0.05, 0.97);

  const round = traits?.round;
  const style = resolveEffectivePlaystyle(profile, {
    round,
    traits,
    mood: mentalEval.mental.mood,
  });
  const isHard = difficulty?.tier === "hard" || difficulty?.tier === "extreme" || traits?.isDeepComplex;
  const isEasyOrShort = difficulty?.tier === "trivial" || difficulty?.tier === "easy" || traits?.isShortRecall;

  // Individual topic affinity ("trúng tủ" vs slight blind spot) when question context exists
  if (questionText && questionText.trim().length > 0 && difficulty?.tier !== "trivial") {
    p += computeSeatQuestionAffinity(profile.seatId, domain, questionText);
  }

  if (style === "toc_do") {
    if (isEasyOrShort || round === "khoiDong") p += 0.1;
    if (isHard) p -= 0.04;
  } else if (style === "cau_kho") {
    if (isHard || traits?.isCalculation || (traits?.points ?? 0) >= 30) p += 0.13;
    else p += 0.03;
  } else if (style === "truc_quan") {
    if (traits?.isVisual || round === "vcnv" || round === "tangToc") p += 0.12;
  } else if (style === "but_pha") {
    if (mentalEval.mental.mood === "hyped" || mentalEval.mental.mood === "clutch") p += 0.11;
    else if (mentalEval.mental.mood === "nervous") p -= 0.06;
    if ((traits?.points ?? 0) >= 30) p += 0.06;
  } else {
    p += 0.035;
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
  if (isStealAttempt) {
    // 5-second steal pressure & hard/extreme uncertainty under VTV3 stage pressure
    const stealPressure =
      0.09 +
      (isHard ? 0.06 : 0) +
      (1 - composureNorm) * 0.09;
    p -= stealPressure;
  }
  if ((isStealAttempt || round === "veDich") && heardWrongAnswers && heardWrongAnswers.length > 0) {
    const interference =
      (isStealAttempt ? 0.04 : 0.01) +
      (1 - composureNorm) * (mentalEval.mental.mood === "nervous" ? 0.09 : 0.05);
    p -= interference;
  }

  // Momentary cognitive focus / stage fluctuation when sampled dynamically
  if (rng) {
    const streakBoost = mentalEval.mental.streak >= 2 ? 0.025 : mentalEval.mental.streak <= -2 ? -0.025 : 0;
    const jitterScale = isStealAttempt ? 0.16 : 0.12;
    p += (rng() - 0.5) * jitterScale + streakBoost;
  }

  // Coefficients are relative: NEVER hard-lock easy/trivial questions if under steal panic, nerves, traps, or interference
  const calmStandardConditions =
    !isStealAttempt &&
    mentalEval.mental.mood !== "nervous" &&
    !hasTrap &&
    (!heardWrongAnswers || heardWrongAnswers.length === 0);
  const softFloor = calmStandardConditions
    ? (difficulty?.minAccuracyFloor ?? 0.05)
    : Math.min(difficulty?.minAccuracyFloor ?? 0.05, isStealAttempt ? 0.18 : 0.55);

  return clamp(Math.max(p, softFloor), 0.04, 0.99);
}

export interface AnswerPoolEntry {
  text: string;
  domain: BotSubjectDomain;
  entityType: QuestionEntityType;
  questionText?: string;
}

/**
 * Collects a strictly PUBLIC pool of already-resolved answers from completed transcript entries
 * and already-opened VCNV rows (ZERO peeking at current hidden or future unrevealed questions!).
 */
export function collectAnswerPool(state: OlympiaState): AnswerPoolEntry[] {
  const pool: AnswerPoolEntry[] = [];
  const seen = new Set<string>();
  const add = (text?: string | null, subject?: string | null, qText?: string | null) => {
    const t = String(text ?? "").trim();
    if (!t) return;
    const norm = normalizeAnswer(t);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    const qClean = qText ? String(qText).trim() : undefined;
    const fromQuestion = qClean ? classifyQuestionEntityType(qClean, subject) : "general";
    const entityType =
      fromQuestion !== "general" ? fromQuestion : inferEntityTypeFromCandidate(t);
    pool.push({
      text: t,
      domain: classifyQuestionDomain(subject, qText),
      entityType,
      questionText: qClean,
    });
  };

  for (const entry of state.transcript ?? []) {
    if (entry.entryKind === "question" && entry.correctAnswer) {
      add(entry.correctAnswer, entry.subject, entry.questionText);
    }
  }
  if (state.vcnv?.rows) {
    for (const r of state.vcnv.rows) {
      if (r.opened) {
        add(r.answer, undefined, r.hint);
      }
    }
  }
  if (state.vcnv?.solvedBy != null && state.vcnv.keyword) {
    add(state.vcnv.keyword, undefined, state.vcnv.centerQuestion?.q);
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
    "HỌC", "SÁCH", "NƯỚC", "HÀ NỘI", "BÓNG ĐÁ", "ĐỔI MỚI", "OLYMPIC", "THỂ THAO", "VIỆT NAM",
    "GIÁO DỤC", "TRÍ TUỆ", "CÔNG NGHỆ", "TRI THỨC", "VĂN HIẾN",
    "GIAO THÔNG", "MÔI TRƯỜNG", "PHÁT TRIỂN", "THƯƠNG MẠI", "KINH DOANH",
    "CÔNG NGHIỆP", "VĂN HÓA HỌC", "XÃ HỘI HỌC", "TRUYỀN THỐNG", "CỘNG ĐỒNG MẠNG",
    "BẢO TỒN DI SẢN", "XÂY DỰNG ĐẤT NƯỚC", "ĐOÀN KẾT DÂN TỘC", "KHOA HỌC KỸ THUẬT", "AN TOÀN GIAO THÔNG",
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
  keyword?: string;
  contextText: string;
  visualClues?: string[];
  cornerLabels?: string[];
  pieceDescriptions?: string[];
  piecesRevealed?: boolean[];
}): string {
  const revealed = opts.piecesRevealed ?? [];
  const centerOpen = Boolean(revealed[4]);
  const openCornerCount = [0, 1, 2, 3].filter((i) => Boolean(revealed[i])).length;
  const rawClues = (opts.visualClues || []).filter(Boolean);

  // 1. Prefer verified real descriptions of the ACTUALLY revealed pieces.
  // When Center Piece #5 is still covered, do NOT present occluded center content as definitive;
  // only speculate tentatively if enough unoccluded visual ratio/detail is available.
  if (Array.isArray(opts.pieceDescriptions) && opts.pieceDescriptions.length > 0 && Array.isArray(opts.piecesRevealed)) {
    const visibleDescs: string[] = [];
    opts.piecesRevealed.forEach((open, idx) => {
      if (open && opts.pieceDescriptions?.[idx]?.trim()) {
        const label = VCNV_CORNER_LABELS[idx] || `mảnh ghép số ${idx + 1}`;
        visibleDescs.push(
          centerOpen
            ? `${label} cho thấy ${opts.pieceDescriptions[idx].trim()}`
            : `phần rìa lộ ra ở ${label} gợi đoán ${opts.pieceDescriptions[idx].trim()}`
        );
      }
    });
    if (visibleDescs.length === 1) return visibleDescs[0];
    if (visibleDescs.length >= 2) return `${visibleDescs[0]} cùng với ${visibleDescs[1]}`;
  }

  // 2. Fallback to honest pixel-measured clues from the visible L-shaped / center patch.
  // When Center Piece #5 is covered and unoccluded patches lack strong detail, skip visual analysis rather than guessing blindly.
  if (!centerOpen && rawClues.length === 0) {
    return "";
  }
  if (rawClues.length >= 2) {
    return `${rawClues[0]} và ${rawClues[1]}`;
  }
  if (rawClues.length === 1) {
    return rawClues[0];
  }
  if (!centerOpen) {
    return "";
  }
  const corner = opts.cornerLabels?.[0] || "ô trung tâm";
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
      `Nhanh gọn thôi ${botName}, cơ sở nào để bạn giải thích cho đáp án vừa rồi?`,
      `${botName} có thể giải thích thật ngắn lý do bạn đưa ra đáp án này không?`,
    ];
    return ultraShort[Math.floor(rng() * ultraShort.length)];
  }

  // 2nd contestant ringing CNV: shorter 1-line contextual follow-up asking for explanation (never repeating the keyword!)
  if (attemptNumber === 2) {
    const secondTemplates = prevWrongCount > 0
      ? [
          `Sau câu trả lời chưa chính xác vừa rồi, bạn ${botName} có thể giải thích vì sao mình lại chọn đáp án này không?`,
          `Ngắn gọn thôi ${botName}, bạn căn cứ vào những dữ kiện nào để giải thích cho đáp án vừa rồi?`,
          `Không ngại áp lực sau lượt trước, bạn ${botName} hãy giải thích cơ sở cho câu trả lời của mình nhé!`,
        ]
      : [
          `Còn bạn ${botName}, ngắn gọn thôi, dữ kiện nào giúp bạn giải thích cho đáp án vừa rồi?`,
          `Bạn ${botName} có thể giải thích ngắn gọn vì sao mình lại đưa ra đáp án này không?`,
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
        return `Dạ, từ gợi ý của ${rowSummaries[0]} và ${rowSummaries[1]} cùng với ${lenText}, em nghĩ tới từ khóa ${kw} ạ!`;
      }
      if (rowSummaries.length === 1) {
        return `Dạ, từ dữ kiện ${rowSummaries[0]} và số chữ cái ${lenText}, em thử đoán Chướng ngại vật là ${kw} ạ!`;
      }
      return `Dạ, đối chiếu ${lenText} nên em mạnh dạn đoán từ khóa ${kw} ạ!`;
    }
    if (rowSummaries.length >= 2) {
      return `Dạ, ghép gợi ý từ ${rowSummaries[0]}, ${rowSummaries[1]} cùng với ${imagery}, em thử liên hệ tới ${kw} ạ!`;
    }
    if (rowSummaries.length === 1) {
      return `Dạ, từ dữ kiện ${rowSummaries[0]} và ${imagery}, em đoán Chướng ngại vật là ${kw} (${lenText}) ạ!`;
    }
    return `Dạ, qua ${imagery} và số chữ cái ${lenText}, em thử đoán từ khóa là ${kw} ạ!`;
  }

  if (!hasImagePieces) {
    if (rowSummaries.length >= 3) {
      return `Dạ, cả ba hàng ngang ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} đều gợi nhắc trực tiếp tới ${kw}, vừa khớp ${lenText} nên em bấm chuông ạ!`;
    }
    if (rowSummaries.length === 2) {
      return `Dạ, hai hàng ngang ${rowSummaries[0]} và ${rowSummaries[1]} đều liên quan đến ${kw}, đối chiếu vừa khớp ${lenText} nên em chốt đáp án là ${kw} ạ!`;
    }
    if (rowSummaries.length === 1) {
      return `Dạ, từ ý nghĩa của hàng ngang ${rowSummaries[0]} kết hợp với ${lenText}, em liên hệ ngay tới ${kw} nên bấm chuông sớm ạ!`;
    }
    return `Dạ, dựa vào số chữ cái ${lenText} và mạch gợi ý, em quyết định bấm chuông trả lời ${kw} ạ!`;
  }

  if (rowSummaries.length >= 3) {
    const templates = [
      `Dạ, cả ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} kết hợp với ${imagery} đều hướng trực tiếp về ${kw} (${lenText}) nên em tự tin bấm chuông ạ!`,
      `Dạ, khi ghép ba dữ kiện ${rowSummaries[0]}, ${rowSummaries[1]} và ${rowSummaries[2]} cùng ${imagery}, em thấy tất cả đều gắn liền với ${kw}, vừa khớp ${lenText} ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  if (rowSummaries.length === 2) {
    const templates = [
      `Dạ, hai hàng ngang ${rowSummaries[0]} và ${rowSummaries[1]} cùng với ${imagery} đều gợi mở rất rõ về ${kw} (${lenText}) nên em chốt đáp án này ạ!`,
      `Dạ, từ dữ kiện ${rowSummaries[0]}, ${rowSummaries[1]} và hình ảnh ${imagery}, em liên hệ ngay tới ${kw} nên bấm chuông trả lời ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  if (rowSummaries.length === 1) {
    const templates = [
      `Dạ, dữ kiện ${rowSummaries[0]} kết hợp cùng ${imagery} giúp em nhận ra ngay từ khóa là ${kw} (${lenText}) ạ!`,
      `Dạ, tuy mới mở ${rowSummaries[0]}, nhưng ghép với ${imagery} thì bức tranh gợi ý hướng thẳng về ${kw} (${lenText}) nên em bấm chuông sớm ạ!`,
    ];
    return templates[Math.floor(rng() * templates.length)];
  }
  return `Dạ, quan sát ${imagery} và đối chiếu vừa khít ${lenText}, em nhận ra từ khóa là ${kw} nên bấm chuông trả lời luôn ạ!`;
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
    // Split only spaced slash or semicolon/pipe alternates ("A / B", "A; B"), NEVER tight ratios/pairs like "A/B" or "3/4"
    const slashParts = raw.split(/\s+\/\s+|\s*[;|]\s*/).map((p) => p.trim()).filter(Boolean);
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

  // 3. Semantic spoken aliases (chemical formulas, places, historical figures) — only in oral mode and never duplicate question noun
  if (!opts.rapidFire) {
    const qNormAlias = stripAccentsLower(opts.questionText ?? "");
    const baseForAlias = candidates[0] || raw;
    const baseNorm = stripAccentsLower(baseForAlias).replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
    for (const group of SEMANTIC_SPOKEN_ALIASES) {
      if (group.keys.includes(baseNorm)) {
        for (const variant of group.variants) {
          const vNorm = stripAccentsLower(variant);
          if (vNorm.startsWith("kim loai ") && /\bkim loai\b/.test(qNormAlias)) continue;
          if (vNorm.startsWith("khi ") && /\b(chat khi|khi nao)\b/.test(qNormAlias)) continue;
          pushUnique(variant);
        }
        break;
      }
    }
  }

  // Also accept natural surname-stripped or common-title variants when unambiguous
  if (candidates.length === 1 && !opts.rapidFire) {
    const words = candidates[0].split(/\s+/).filter(Boolean);
    if (
      words.length >= 2 &&
      words.length <= 4 &&
      /^(Sông|Đỉnh|Núi|Hồ|Biển|Thành phố|Tỉnh|Nhà|Hội|Thuyết)\s+/i.test(candidates[0])
    ) {
      // keep full clean form primary, occasionally natural phrasing in formatNaturalSpokenAnswer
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
      else if (/\bthe ky\b/.test(qNorm)) chosen = `Thế kỷ ${chosen}`;
    }
  }

  return chosen;
}

export function getRulesetSkipProbabilityFactor(rulesetId?: RulesetId): number {
  if (!rulesetId) return 0.03;
  if (/^O(1[3-9]|2[01])$/.test(rulesetId)) return 0.45;
  if (rulesetId === "O22") return 0.2;
  if (rulesetId === "O23") return 0.1;
  return 0.03;
}

export interface OralConfidenceEvaluation {
  confidence: number;
  tier: "very_confident" | "steady" | "hesitant";
  onsetDelayMs: number;
  volumeBoost: number;
  pitchShiftPct: number;
  loudShout: boolean;
}

/**
 * Multi-factor oral response timing & vocal confidence evaluator:
 * Combines Nội lực (knowledge/prob), Phản xạ (speed), Tinh thần/Bản lĩnh (composure + mood + pressure),
 * Tự tin/Quyết đoán (boldness), and question complexity inside the live clock budget.
 */
export function evaluateOralConfidenceAndTiming(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  isCorrect: boolean;
  prob?: number;
  questionLength?: number;
  round?: "khoiDong" | "veDich" | "cauHoiPhu";
  rapidFire?: boolean;
  maxBudgetMs?: number;
  minFloorMs?: number;
  rng?: () => number;
}): OralConfidenceEvaluation {
  const rng = opts.rng ?? Math.random;
  const kNorm = clamp(opts.profile.knowledge / 100, 0.1, 0.99);
  const sNorm = clamp(opts.profile.speed / 100, 0.1, 0.99);
  const bNorm = clamp(opts.profile.boldness / 100, 0.1, 0.99);
  const cNorm = clamp(opts.profile.composure / 100, 0.1, 0.99);
  const mood = opts.mentalEval.mental.mood;
  const pressure = clamp(opts.mentalEval.mental.pressureLevel ?? 0.25, 0, 1);

  const moodConfDelta =
    mood === "hyped" ? 0.1 : mood === "clutch" ? 0.08 : mood === "nervous" ? -0.14 : 0.02;
  const qLen = opts.questionLength ?? 65;
  const lengthDrag = qLen > 120 ? -0.07 : qLen < 55 ? 0.06 : 0;
  const baseSignal = opts.isCorrect
    ? clamp((opts.prob ?? kNorm) * 0.52 + kNorm * 0.28 + bNorm * 0.22 + cNorm * 0.12 + moodConfDelta + lengthDrag, 0.35, 0.99)
    : clamp((opts.prob ?? kNorm * 0.55) * 0.32 + bNorm * 0.28 + moodConfDelta - 0.16 + lengthDrag, 0.12, 0.79);

  // Occasional small human variance without giving wrong answers unearned 0.85+ overconfidence often
  const rawConfidence = clamp(baseSignal + (rng() - 0.5) * 0.12, 0.1, 0.99);
  const tier: OralConfidenceEvaluation["tier"] =
    rawConfidence >= 0.82 ? "very_confident" : rawConfidence >= 0.45 ? "steady" : "hesitant";
  const loudShout = tier === "very_confident";

  const minFloor = Math.max(120, opts.minFloorMs ?? (opts.rapidFire ? 180 : 240));
  const defaultBudget =
    opts.round === "veDich" ? 13000 : opts.rapidFire ? 1750 : 4400;
  const budget = Math.max(minFloor + 120, opts.maxBudgetMs ?? defaultBudget);

  // Multi-factor thinking duration: shaped by speed, composure under pressure, knowledge recall, and confidence
  const pressureDrag = pressure * (1 - cNorm) * (opts.round === "veDich" ? 1600 : 420);
  let targetMs: number;
  if (loudShout) {
    // Very confident: reacts almost right away once signal/mic opens
    targetMs =
      opts.round === "veDich"
        ? 450 + rng() * 550 - sNorm * 140
        : 180 + rng() * 240 + (opts.rapidFire ? 40 : 80);
  } else if (tier === "steady") {
    const baseMs =
      opts.round === "veDich"
        ? 2800 - sNorm * 950 - kNorm * 450 + rng() * 1400
        : opts.rapidFire
        ? 680 - sNorm * 160 + rng() * 340
        : 950 - sNorm * 280 + rng() * 650;
    targetMs = (baseMs + pressureDrag) * opts.mentalEval.delayMultiplier;
  } else {
    // Hesitant / genuinely thinking through uncertain answer
    const baseMs =
      opts.round === "veDich"
        ? 5200 - sNorm * 1100 + rng() * 2600
        : opts.rapidFire
        ? 900 + rng() * 480
        : 1450 + rng() * 1150;
    targetMs = (baseMs + pressureDrag) * opts.mentalEval.delayMultiplier;
  }

  const onsetDelayMs = Math.round(clamp(targetMs, minFloor, budget));
  return {
    confidence: +rawConfidence.toFixed(3),
    tier,
    onsetDelayMs,
    volumeBoost: loudShout ? 2.2 : tier === "hesitant" ? 1.55 : 1.85,
    pitchShiftPct: loudShout ? 5 : tier === "hesitant" ? -2 : 0,
    loudShout,
  };
}

export function formatNaturalSpokenAnswer(opts: {
  rawAnswer: string;
  isCorrect: boolean;
  mood: BotMood;
  rapidFire?: boolean;
  hesitant?: boolean;
  confidence?: number;
  round?: string;
  questionText?: string;
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const clean = String(opts.rawAnswer ?? "")
    .trim()
    .replace(/(?:[\s,.;!?…]+ạ\s*[.!?…]*)+$/iu, (m) => (m.includes("?") ? "?" : ""))
    .trim();
  const dedupeA = (txt: string) =>
    txt
      .replace(/(\bạ\b)(?:[\s,.!?…]*\bạ\b)+/giu, "$1")
      .replace(/\s+([,.!?…])/g, "$1")
      .trim();
  if (/nhường các bạn|nhường lại|chưa nhớ|quên mất|không nhớ|chưa nghĩ ra|chưa kịp tính|em chịu|thôi bỏ qua|em quên/i.test(clean)) {
    return clean;
  }
  if (!clean || /^em xin bỏ qua/i.test(clean) || /^bỏ qua/i.test(clean)) {
    if (opts.rapidFire) {
      const rapidSkips = ["Bỏ qua ạ!", "Thôi bỏ qua!", "Bỏ qua!", "Em quên!", "Cho qua ạ!"];
      return rapidSkips[Math.floor(rng() * rapidSkips.length)];
    }
    const shortSkips = [
      "Thôi bỏ qua ạ!",
      "Em quên mất rồi ạ!",
      "Em chưa nhớ ra ạ!",
      "Bỏ qua ạ!",
      "Em chịu câu này ạ!",
      "Em chưa rõ lắm ạ!",
    ];
    return shortSkips[Math.floor(rng() * shortSkips.length)];
  }
  if (opts.rapidFire || opts.round === "khoiDong") {
    // Khởi Động (all eras O13-O27) & rapidFire: crisp & clear, never verbose
    if (opts.hesitant) {
      return rng() < 0.5 ? `À... ${clean}!` : `${clean} ạ!`;
    }
    return rng() < 0.25 ? `${clean} ạ!` : clean;
  }

  // If `clean` is already a full first-person / hesitant / skip sentence (e.g. "Em không chắc lắm"),
  // return it directly without wrapping in redundant prefixes like "Hình như là em không chắc lắm ạ!".
  if (
    /^(?:dạ|à\.\.\.|ừm|thưa\s+anh\s+chị|câu\s+này|câu\s+trả\s+lời|đáp\s+án|hình\s+như|theo\s+em|em\s+(?:nghĩ|đoán|chọn|không|chưa|chịu|xin)|bỏ\s+qua|chịu)/iu.test(
      clean
    )
  ) {
    return dedupeA(/[.!?]$/.test(clean) ? clean : `${clean} ạ!`);
  }

  const lowerLead = clean.charAt(0).toLowerCase() + clean.slice(1);
  const keepCaseClean = /^[A-ZĐÂĂÊÔƠƯ]{2,}|^[A-ZÀ-Ỹ][a-zà-ỹ]+\s+[A-ZÀ-Ỹ]/.test(clean) ? clean : lowerLead;
  const isYesNoOrBool = /^(đúng|sai|có|không)$/i.test(clean);
  const isNumericOrYear = /^(?:năm\s+|thế kỷ\s+)?\d+(?:[.,]\d+)?(?:\s*%|\s*độ|\s*người)?$/i.test(clean);
  const conf = typeof opts.confidence === "number" ? opts.confidence : undefined;
  const isVeryConfident = conf != null ? conf >= 0.80 : opts.mood === "hyped" || opts.mood === "clutch";
  const isHesitant = Boolean(
    opts.hesitant || (conf != null && conf < 0.42 && !opts.isCorrect) || (opts.mood === "nervous" && !opts.isCorrect)
  );

  if (isYesNoOrBool) {
    if (isHesitant) {
      return dedupeA(rng() < 0.5 ? `Em nghĩ là ${keepCaseClean} ạ!` : `Dạ... ${keepCaseClean} ạ!`);
    }
    return dedupeA(rng() < 0.55 ? `Dạ ${keepCaseClean} ạ!` : `${clean} ạ!`);
  }

  if (isHesitant && !isVeryConfident) {
    const hesitantTemplates = isNumericOrYear
      ? [
          `Khoảng ${keepCaseClean} ạ!`,
          `Dạ... ${keepCaseClean} ạ!`,
          `Em nghĩ là ${keepCaseClean} ạ!`,
        ]
      : [
          `Hình như là ${keepCaseClean} ạ!`,
          `Dạ... em nghĩ là ${keepCaseClean} ạ!`,
          `Theo em là ${keepCaseClean} ạ!`,
        ];
    return dedupeA(hesitantTemplates[Math.floor(rng() * hesitantTemplates.length)]);
  }

  if (isVeryConfident) {
    const sharpTemplates = [
      `${clean}!`,
      `Dạ ${clean}!`,
      `${clean} ạ!`,
      `Dạ, ${clean} ạ!`,
    ];
    return dedupeA(sharpTemplates[Math.floor(rng() * sharpTemplates.length)]);
  }

  // Về Đích preserves a ~15% chance of formal "Câu trả lời của em là..." on non-numeric phrases
  if (opts.round === "veDich" && !isNumericOrYear && rng() < 0.15) {
    return dedupeA(`Câu trả lời của em là ${keepCaseClean} ạ!`);
  }

  const naturalTemplates = isNumericOrYear
    ? [`Dạ ${keepCaseClean} ạ!`, `${clean} ạ!`, `${clean}!`]
    : [
        `Dạ, ${clean} ạ!`,
        `${clean} ạ!`,
        `Em nghĩ là ${keepCaseClean} ạ!`,
        `Theo em là ${keepCaseClean} ạ!`,
        `${clean}!`,
      ];
  return dedupeA(naturalTemplates[Math.floor(rng() * naturalTemplates.length)]);
}

/**
 * Generates a natural contestant reply when MC follows up with a question (e.g. "Bạn có chắc chắn không?").
 */
function extractPromptClueSnippet(questionText?: string | null): string {
  const clean = String(questionText ?? "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[?!.,;:"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const stop = new Set([
    "trong", "những", "nhưng", "của", "các", "với", "cho", "là", "gì", "nào", "này",
    "được", "theo", "từ", "khi", "về", "hay", "hoặc", "một", "có", "không", "bằng",
    "sau", "trước", "đến", "gọi", "tên", "biết", "hãy", "nêu", "cho biết", "bao nhiêu",
  ]);
  const words = clean.split(" ").filter((w) => w.length >= 2 && !stop.has(w.toLowerCase()));
  if (words.length >= 2) {
    return words.slice(0, Math.min(4, words.length)).join(" ");
  }
  return clean.split(" ").slice(0, 4).join(" ");
}

export function buildContestantMcFollowUpReply(opts: {
  mood: BotMood;
  confidence?: number;
  isCorrect: boolean;
  hopeStarActive?: boolean;
  mcQuestionText?: string;
  questionText?: string;
  spokenAnswer?: string;
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const conf = typeof opts.confidence === "number" ? opts.confidence : opts.isCorrect ? 0.78 : 0.45;
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
  const mcNorm = stripAccentsLower(opts.mcQuestionText ?? "");
  const isWhyOrClueQuestion =
    /\b(vi sao|tai sao|ly do|du kien nao|co so nao|can cu)\b/.test(mcNorm);
  const clue = extractPromptClueSnippet(opts.questionText);

  if (isWhyOrClueQuestion) {
    if (clue) {
      if (conf >= 0.76 || opts.mood === "hyped" || opts.mood === "clutch") {
        return pick([
          `Dạ ngay khi nghe nhắc tới "${clue}" là em nhớ ngay kiến thức phần này nên tự tin chốt luôn ạ!`,
          `Dạ em bám thẳng vào chi tiết "${clue}" trong đề để suy luận ra đáp án vừa rồi ạ!`,
          `Dạ phần kiến thức về "${clue}" em có ôn khá kỹ trước khi thi nên nghe xong là nhận ra ngay ạ!`,
        ]);
      }
      if (conf >= 0.5) {
        return pick([
          `Dạ từ chi tiết "${clue}" trong câu hỏi, em liên hệ với kiến thức đã học rồi chọn phương án hợp lý nhất ạ!`,
          `Dạ em dựa vào ý "${clue}" để loại trừ các phương án khác và chốt đáp án này ạ!`,
          `Dạ nghe nhắc đến "${clue}" nên em suy luận nhanh theo hướng quen thuộc nhất ạ!`,
        ]);
      }
      return pick([
        `Dạ câu này khá khó, em chỉ kịp bám vào chi tiết "${clue}" để phán đoán nhanh thôi ạ!`,
        `Dạ lúc này em hơi hồi hộp, em dựa vào gợi ý "${clue}" để đưa ra phương án khả dĩ nhất ạ!`,
      ]);
    }
    if (conf >= 0.76 || opts.mood === "hyped" || opts.mood === "clutch") {
      return pick([
        "Dạ phần kiến thức này em đã ôn khá kỹ trước khi thi nên khi nghe đề bài là em nhận ra ngay ạ!",
        "Dạ em từng gặp dạng câu hỏi tương tự trong lúc ôn luyện nên khá tự tin chốt phương án này ạ!",
      ]);
    }
    if (conf >= 0.5) {
      return pick([
        "Dạ em liên hệ từ kiến thức đã học rồi dùng phương pháp loại trừ để chọn đáp án này ạ!",
        "Dạ em cân nhắc giữa hai khả năng và thấy phương án này khớp kiến thức nhất ạ!",
      ]);
    }
    return pick([
      "Dạ lúc này em hơi hồi hộp nhưng vẫn cố gắng phán đoán theo trí nhớ của mình ạ!",
      "Dạ em chưa chắc chắn tuyệt đối nhưng đây là phương án hợp lý nhất mà em nghĩ tới lúc đó ạ!",
    ]);
  }

  if (conf >= 0.8 || opts.mood === "hyped" || opts.mood === "clutch") {
    return pick([
      "Dạ em chắc chắn với phương án này ạ!",
      "Dạ em giữ nguyên câu trả lời của mình ạ!",
      opts.hopeStarActive
        ? "Dạ đã đặt Ngôi sao hy vọng nên em quyết tâm giữ nguyên đáp án này ạ!"
        : "Dạ em rất tự tin với câu trả lời vừa rồi ạ!",
    ]);
  }
  if (conf >= 0.52) {
    return pick([
      "Dạ em vẫn giữ nguyên phương án này ạ, hy vọng là chính xác!",
      "Dạ em tin vào suy luận của mình nên giữ nguyên đáp án ạ!",
      "Dạ em có cân nhắc kỹ trước khi chốt câu trả lời này ạ!",
    ]);
  }
  return pick([
    "Dạ em hơi phân vân một chút nhưng vẫn giữ câu trả lời này ạ!",
    "Dạ em chưa chắc chắn hoàn toàn nhưng vẫn xin giữ nguyên đáp án ạ!",
  ]);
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

export const LITERATURE_WORK_DISTRACTORS = [
  "Tắt đèn", "Số đỏ", "Chí Phèo", "Lão Hạc", "Vợ nhặt", "Rừng xà nu", "Chiếc thuyền ngoài xa",
  "Truyện Kiều", "Bình Ngô đại cáo", "Nam quốc sơn hà", "Việt Bắc", "Tây Tiến", "Sóng", "Đất nước",
  "Vợ chồng A Phủ", "Ai đã đặt tên cho dòng sông", "Người lái đò sông Đà", "Hồn Trương Ba, da hàng thịt",
];

export const ATHLETE_PERSON_DISTRACTORS = [
  "Hoàng Xuân Vinh",
  "Nguyễn Thị Ánh Viên",
  "Lê Quang Liêm",
  "Nguyễn Tiến Minh",
  "Trần Hiếu Ngân",
  "Hoàng Anh Tuấn",
  "Nguyễn Huy Hoàng",
  "Quách Thị Lan",
  "Nguyễn Thị Oanh",
  "Trương Thanh Hằng",
  "Nguyễn Quang Hải",
  "Thạch Kim Tuấn",
  "Chu Hoàng Diệu Linh",
  "Michael Phelps",
  "Usain Bolt",
];

export const PLACE_DISTRACTORS = [
  "Hà Nội",
  "Huế",
  "Đà Nẵng",
  "Cần Thơ",
  "Hải Phòng",
  "Việt Nam",
  "Nhật Bản",
  "Pháp",
  "Đức",
  "Hoa Kỳ",
  "Sông Hồng",
  "Sông Mê Kông",
  "Vịnh Hạ Long",
  "Châu Á",
  "Châu Âu",
  "Thái Bình Dương",
];

export const CHEMICAL_DISTRACTORS = [
  "Oxy",
  "Hydro",
  "Nitơ",
  "Cacbon",
  "Sắt",
  "Đồng",
  "Nhôm",
  "Natri",
  "Clo",
  "Heli",
  "Lưu huỳnh",
  "Kẽm",
  "Bạc",
  "Axit sunfuric",
  "Natri clorua",
  "Amoniac",
  "Metan",
];

const HISTORY_EVENT_DISTRACTORS = [
  "Chiến thắng Bạch Đằng", "Chiến thắng Điện Biên Phủ", "Chiến thắng Ngọc Hồi - Đống Đa",
  "Hiệp định Giơ-ne-vơ", "Hiệp định Paris", "Cách mạng Tháng Tám", "Khởi nghĩa Lam Sơn",
  "Chiến dịch Biên giới", "Chiến dịch Việt Bắc", "Tổng tiến công Xuân 1968", "Chiến thắng Chi Lăng",
  "Chiến dịch Hồ Chí Minh",
];

const RESEARCH_METHOD_DISTRACTORS = [
  "Quan sát tham dự", "Phỏng vấn sâu", "Thảo luận nhóm tập trung", "Nghiên cứu tình huống",
  "Phân tích nội dung", "Dân tộc học truyền thống", "Khảo sát bằng bảng hỏi", "Phương pháp thực nghiệm",
  "Lý thuyết nền", "Phân tích diễn ngôn", "Phương pháp hồi quy tuyến tính", "Kiểm định giả thuyết",
];

const LITERATURE_PERSON_DISTRACTORS = [
  "Nguyễn Du", "Nam Cao", "Xuân Diệu", "Huy Cận", "Ngô Tất Tố", "Vũ Trọng Phụng", "Kim Lân",
  "Nguyễn Tuân", "Tô Hoài", "Hồ Xuân Hương", "Nguyễn Khuyến", "Tế Hanh", "Xuân Quỳnh", "Nguyễn Minh Châu",
  "Tố Hữu", "Chế Lan Viên", "Hàn Mặc Tử", "Thạch Lam", "Nguyễn Khoa Điềm", "Quang Dũng",
];

const HISTORY_PERSON_DISTRACTORS = [
  "Trần Hưng Đạo", "Lý Thường Kiệt", "Quang Trung", "Lê Lợi", "Ngô Quyền", "Lý Thái Tổ",
  "Đinh Bộ Lĩnh", "Nguyễn Trãi", "Hai Bà Trưng", "Bà Triệu", "Lê Thánh Tông", "Phan Bội Châu",
  "Phan Châu Trinh", "Võ Nguyên Giáp", "Nguyễn Ái Quốc", "Trần Nhân Tông", "Trần Quốc Toản",
];

const WORLD_HISTORY_PERSON_DISTRACTORS = [
  "Napoleon Bonaparte", "Julius Caesar", "Alexander Đại đế", "Abraham Lincoln", "George Washington",
  "Winston Churchill", "Peter Đại đế", "Thành Cát Tư Hãn", "Nelson Mandela", "Mahatma Gandhi",
];

const MATH_CS_PERSON_DISTRACTORS = [
  "Pythagore", "Euler", "Gauss", "Euclid", "Descartes", "Alan Turing", "Lê Văn Thiêm",
  "Pierre de Fermat", "Isaac Newton", "Gottfried Leibniz", "Blaise Pascal", "John von Neumann",
  "Ada Lovelace", "Carl Jacobi", "Ngô Bảo Châu",
];

const PHYSICS_CHEM_PERSON_DISTRACTORS = [
  "Isaac Newton", "Albert Einstein", "Marie Curie", "Dmitri Mendeleev", "Galileo Galilei",
  "Michael Faraday", "Blaise Pascal", "James Watt", "Nikola Tesla", "Thomas Edison",
  "Antoine Lavoisier", "Robert Boyle", "Heinrich Hertz", "James Clerk Maxwell", "Niels Bohr",
];

const BIO_MED_PERSON_DISTRACTORS = [
  "Charles Darwin", "Gregor Mendel", "Louis Pasteur", "Alexandre Yersin", "Hippocrates",
  "Rosalind Franklin", "James Watson", "Alexander Fleming", "Tôn Thất Tùng", "Đặng Văn Ngữ",
  "Carl Linnaeus", "William Harvey",
];

const ART_MUSIC_PERSON_DISTRACTORS = [
  "Wolfgang Mozart", "Ludwig van Beethoven", "Pablo Picasso", "Leonardo da Vinci", "Văn Cao",
  "Trịnh Công Sơn", "Vincent van Gogh", "Frédéric Chopin", "Johann Sebastian Bach", "Phạm Tuyên",
  "Đặng Thái Sơn", "Tô Ngọc Vân", "Bùi Xuân Phái",
];

const GENERAL_PERSON_DISTRACTORS = [
  ...PHYSICS_CHEM_PERSON_DISTRACTORS.slice(0, 5),
  ...BIO_MED_PERSON_DISTRACTORS.slice(0, 4),
  ...MATH_CS_PERSON_DISTRACTORS.slice(0, 4),
  "Aristotle", "Archimedes", "Marco Polo", "Christopher Columbus", "Neil Armstrong",
];

const PROMPT_MENTAL_RUT_TRAPS: Array<{ pattern: RegExp; options: string[] }> = [
  { pattern: /\b(cuc dai|cuc tieu)\b/, options: ["Cực đại", "Cực tiểu"] },
  { pattern: /\b(dong bien|nghich bien)\b/, options: ["Đồng biến", "Nghịch biến"] },
  { pattern: /\b(noi sinh|ngoai sinh)\b/, options: ["Nội sinh", "Ngoại sinh"] },
  { pattern: /\b(chu quan|khach quan)\b/, options: ["Chủ quan", "Khách quan"] },
  { pattern: /\b(maximin|maximax|minimax|wald|hurwicz|laplace)\b/, options: ["Maximin", "Maximax", "Minimax", "Hurwicz", "Laplace"] },
  { pattern: /\b(dinh tinh|dinh luong)\b/, options: ["Định tính", "Định lượng"] },
  { pattern: /\b(huu tinh|vo tinh)\b/, options: ["Hữu tính", "Vô tính"] },
  { pattern: /\b(thu cap|so cap)\b/, options: ["Sơ cấp", "Thứ cấp"] },
];

export interface BlindGuessOptions {
  domain: BotSubjectDomain;
  mode: "vcnv" | "tangToc" | "oral";
  questionText?: string | null;
  visibleSubject?: string | null;
  entityType?: QuestionEntityType;
  vcnvTargetLength?: number;
  vcnvOpenedWords?: string[];
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  allowSkip?: boolean;
  skipChance?: number;
  rulesetId?: RulesetId;
  veDichOwnerMode?: boolean;
  forceConcreteGuess?: boolean;
  difficultyTier?: QuestionDifficultyTier;
  aiDistractors?: string[];
  aiShouldPass?: boolean;
  aiConfidence?: number;
  suppressGenericJargon?: boolean;
  forbiddenAnswers?: string[];
  rng?: () => number;
}

function extractVisibleOrderingTokens(qRaw: string): string[] {
  const labeled = Array.from(qRaw.matchAll(/(?:^|[\s;(])([A-Z])\s*[.):-]\s*/g)).map((m) => m[1].toUpperCase());
  const uniqueLabeled = Array.from(new Set(labeled));
  if (uniqueLabeled.length >= 3 && uniqueLabeled.length <= 26) return uniqueLabeled;
  const romanLabeled = Array.from(
    qRaw.matchAll(/(?:^|[\s;(])(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV)\s*[.):-]\s*/g)
  ).map((m) => m[1].toUpperCase());
  const uniqueRoman = Array.from(new Set(romanLabeled));
  if (uniqueRoman.length >= 3 && uniqueRoman.length <= 15) return uniqueRoman;
  const compactAlpha = /\b([A-Z])(?:[-,\s/]+([A-Z])){2,25}\b/.exec(qRaw);
  if (compactAlpha) {
    const seq = Array.from(new Set(compactAlpha[0].toUpperCase().match(/[A-Z]/g) ?? []));
    if (seq.length >= 3 && seq.length <= 26) return seq;
  }
  const numLabeled = Array.from(qRaw.matchAll(/(?:^|[\s;(])([1-9]\d?)\s*[.):-]\s*/g)).map((m) => m[1]);
  const uniqueNum = Array.from(new Set(numLabeled));
  if (uniqueNum.length >= 3 && uniqueNum.length <= 99) return uniqueNum;
  const compactNum = /\b([1-9]\d?)(?:[-,\s/]+([1-9]\d?)){2,25}\b/.exec(qRaw);
  if (compactNum) {
    const seq = Array.from(new Set(compactNum[0].match(/[1-9]\d?/g) ?? []));
    if (seq.length >= 3 && seq.length <= 99) return seq;
  }
  return [];
}

function inferOrderingCountAndKind(qNorm: string): { count: number; prefersNumbers: boolean } {
  const prefersNumbers =
    /\b(chu so|con so|hinh\s*1|o\s*1|so\s*1|buoc\s*1|1\s*[-,]\s*2|day so|bang so)\b/.test(qNorm) &&
    !/\bchu cai\b/.test(qNorm);
  const unitPattern =
    "(?:chu cai|chu so|hinh|anh|cot moc|su kien|buoc|muc|phuong an|o|so|giai doan|nhan vat|quoc gia|dia danh|tac pham|yeu to|thanh phan)";
  const digitMatch = new RegExp(`\\b(\\d{1,2})\\s*${unitPattern}\\b`).exec(qNorm);
  if (digitMatch) {
    const rawN = Number(digitMatch[1]);
    const maxN = prefersNumbers ? 99 : 26;
    return { count: Math.max(2, Math.min(maxN, rawN)), prefersNumbers };
  }
  const wordMap: Record<string, number> = {
    hai: 2,
    ba: 3,
    bon: 4,
    tu: 4,
    nam: 5,
    sau: 6,
    bay: 7,
    tam: 8,
    chin: 9,
    muoi: 10,
    "muoi mot": 11,
    "muoi hai": 12,
  };
  const wordMatch = new RegExp(
    `\\b(muoi mot|muoi hai|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\\s*${unitPattern}\\b`
  ).exec(qNorm);
  if (wordMatch && wordMap[wordMatch[1]]) {
    return { count: wordMap[wordMatch[1]], prefersNumbers };
  }
  return { count: 4, prefersNumbers };
}

export type ExpectedAnswerKind =
  | "percent"
  | "ratio"
  | "century"
  | "year"
  | "number"
  | "text";

export function inferExpectedAnswerKind(
  qLower: string,
  qNorm: string
): ExpectedAnswerKind {
  // Interrogative focus guard: when the question explicitly asks WHAT variable, concept, factor, person,
  // place, method, or name (e.g. "hệ số R-squared phản ánh tỷ lệ phần trăm biến thiên của biến nào?"),
  // do NOT hijack entityType to "percent" / "ratio" / "number" merely because "%" or "hệ số" appears earlier!
  const asksConceptualTextTarget =
    /\b(?:cua|ve|la)\s+(?:bien|yeu to|chi so|he so|khai niem|mo hinh|phuong phap|thuat ngu|nguyen ly|dinh luat|hien tuong|bo phan|thanh phan|cong cu|giai phap|chien luoc|san pham|thi truong|nganh|linh vuc)\s+(?:nao|gi)\b/.test(
      qNorm
    ) ||
    /\b(?:bien|yeu to|khai niem|mo hinh|phuong phap|thuat ngu|nguyen ly|dinh luat|chien luoc|cong cu|doi tuong|nhom|loai|ten goi)\s+(?:nao|gi|ten la gi)\b/.test(
      qNorm
    ) ||
    /\b(?:goi la gi|co ten la gi|ten la gi|ten goi nao|la ai|o dau|quoc gia nao|tinh nao|thanh pho nao)\b/.test(
      qNorm
    );

  // Explicit numeric/percentage interrogatives (only accept percent/ratio if question actually asks for quantity)
  const asksHowMuchPercent =
    /\b(bao nhieu phan tram|bao nhieu %|chiem bao nhieu phan tram|chiem bao nhieu %|ty le phan tram la bao nhieu|ti le phan tram la bao nhieu|dat bao nhieu phan tram)\b/.test(
      qNorm
    ) ||
    (!asksConceptualTextTarget &&
      (/\b(ty le phan tram|ti le phan tram|chiem bao nhieu %|phan tram nao)\b/.test(qNorm) ||
        qLower.includes("%")));

  if (asksHowMuchPercent) {
    return "percent";
  }
  if (
    !asksConceptualTextTarget &&
    /\b(ty le|ti le|xac suat|phan so|ti so|ty so|gap may lan|bang may phan)\b/.test(
      qNorm
    )
  ) {
    return "ratio";
  }
  if (/\bthe ky (nao|thu may|may)\b/.test(qNorm)) {
    return "century";
  }
  if (
    /(?:^|[^\p{L}])(?:năm\s+nào|vào\s+năm(?:\s+(?:nào|bao\s+nhiêu|mấy))?(?!\s+\d)|năm\s+bao\s+nhiêu|diễn\s+ra\s+năm|thành\s+lập\s+năm|ra\s+đời\s+năm|mất\s+năm|sinh\s+năm|từ\s+năm\s+nào|số\s+năm)(?:$|[^\p{L}])/iu.test(
      qLower
    ) ||
    (!/[^\x00-\x7F]/.test(qLower) &&
      /(?<!viet\s)\b(nam nao|vao nam(?:\s+(?:nao|bao nhieu|may))?(?!\s+\d)|nam bao nhieu|dien ra nam|thanh lap nam|ra doi nam|mat nam|sinh nam|tu nam nao|so nam)\b/.test(
        qNorm
      ))
  ) {
    return "year";
  }
  if (
    !asksConceptualTextTarget &&
    (/\b(co bao nhieu|co may|gom bao nhieu|bao nhieu|bao lau|may ngay|may thang|may nam|may lan|so nao|so may|gia tri|ket qua|con so|dien so|so thich hop|con thieu|tinh tong|tinh hieu|tinh tich|tinh thuong|bang bao nhieu|chu vi|dien tich|the tich|khoi luong|van toc|toc do|nong do|so mol|nhiet do|chieu cao|chieu dai|do dai|ban kinh|duong kinh|tuoi|toa do|hoanh do|tung do)\b/.test(
      qNorm
    ) ||
      /(\d+(?:[.,]\d+)?)\s*([+\-x*÷:/])\s*(\d+(?:[.,]\d+)?)/.test(qLower))
  ) {
    return "number";
  }
  return "text";
}

const PERSON_ROLE_MODIFIER_STOP =
  "(?!nao\\b|gi\\b|dau\\b|khi\\b|tac pham\\b|bai tho\\b|tieu thuyet\\b|truyen\\b|ca khuc\\b|bai hat\\b|phim\\b|tinh\\b|thanh pho\\b|quoc gia\\b|nuoc\\b|song\\b|nui\\b|the ky\\b|chat\\b|nguyen to\\b|viet(?!\\s+nam)\\b|sang tac\\b|(?<!bong\\s)da\\b|duoc\\b|se\\b|dang\\b|bi\\b|la\\b)";

const PERSON_ROLE_NOUN_PATTERN = new RegExp(
  "\\b(?:" +
    "van dong vien|vdv|xa thu|cau thu|tay vot|ky luc gia|huan luyen vien|do vat|kiem si|cua ro|vo si|" +
    "tac gia|nha van|nha tho|nha khoa hoc|nha toan hoc|nha vat ly|nha vat li|nha hoa hoc|nha sinh hoc|nha su hoc|nha dia ly|nha dia li|nha quan tri|nha quan ly|nha kinh te|nha bac hoc|nha phat minh|nha tham hiem|nha bao|nha giao|nha nghien cuu|nha thiet ke|" +
    "nhac si|hoa si|ca si|dien vien|dao dien|danh tuong|vi vua|hoang de|anh hung|vi anh hung|nhan vat|vi lanh tu|lanh tu|chu tich|thu tuong|tong thong|phi hanh gia|kien truc su|bac si|giao su|tien si|" +
    "nha\\s+(?!nuoc\\b|may\\b|hat\\b|ga\\b|tho\\b|xuat ban\\b|tu\\b|lao\\b|san\\b|rong\\b|bep\\b|kho\\b|hang\\b|xe\\b|truong\\b|sach\\b|thuoc\\b|ve sinh\\b|nghi\\b|tro\\b|ly\\b|tran\\b|le\\b|nguyen\\b|dinh\\b|ho\\b|mac\\b|hau le\\b|tien le\\b|tay son\\b|ngo\\b|trieu\\b|minh\\b|thanh\\b|duong\\b|tong\\b|han\\b|tan\\b|chu\\b)[a-z0-9-]+" +
    ")(?:" +
    `\\s+${PERSON_ROLE_MODIFIER_STOP}[a-z0-9-]+` +
    "){0,6}\\s+(?:nao|la ai|ten gi|ten la gi)\\b"
);

function matchesAsksForPerson(qNorm: string, qLower?: string): boolean {
  if (
    /\b(ai la|la ai|la nguoi nao|nguoi nao da|nguoi nao la|ai da|ai duoc|nguoi dau tien|ten cua tac gia|tac gia cua|tac gia la|chan dung ai|nhan vat lich su nao)\b/.test(
      qNorm
    )
  ) {
    return true;
  }
  if (
    qLower &&
    /(?:^|[^\p{L}])nhà\s+thờ(?:$|[^\p{L}])/iu.test(qLower) &&
    !/(?:^|[^\p{L}])nhà\s+thơ(?:$|[^\p{L}])/iu.test(qLower)
  ) {
    const maskedNorm = qNorm.replace(/\bnha\s+tho\b/g, "nha_cong_trinh");
    return PERSON_ROLE_NOUN_PATTERN.test(maskedNorm);
  }
  return PERSON_ROLE_NOUN_PATTERN.test(qNorm);
}

/**
 * Classifies an Olympia question strictly from visible prompt/subject into one of 10 entity types
 * without ever seeing `correctAnswer`.
 */
export function classifyQuestionEntityType(
  questionText?: string | null,
  visibleSubject?: string | null
): QuestionEntityType {
  const qRaw = String(questionText ?? "").trim();
  if (!qRaw) return "general";
  const qLower = qRaw.toLowerCase();
  const visibleCombined = [visibleSubject, qRaw].filter(Boolean).join(" ");
  const qNorm = stripAccentsLower(visibleCombined);
  const qOnlyNorm = stripAccentsLower(qRaw);

  const numericKind = inferExpectedAnswerKind(qLower, qOnlyNorm);
  if (numericKind !== "text") {
    return numericKind;
  }

  if (matchesAsksForPerson(qOnlyNorm, qLower)) {
    return "person";
  }

  if (
    /\b(nguyen to nao|nguyen to hoa hoc|kim loai nao|phi kim nao|axit nao|bazo nao|muoi nao|hop chat nao|chat hoa hoc nao|cong thuc hoa hoc|ky hieu hoa hoc|phan tu nao)\b/.test(
      qNorm
    ) ||
    /(?:^|[^\p{L}])(?:chất khí nào|khí nào|chất nào)(?:$|[^\p{L}])/iu.test(qLower)
  ) {
    return "chemical";
  }

  if (
    /\b(tac pham|bai tho|tap tho|truyen ngan|truyen dai|tieu thuyet|but ky|tuy but|hoi ky|vo kich|ca khuc|bai hat|bo phim|buc tranh|tuyen ngon|bai hich|cuon sach|quyen sach)(?:\s+(?!nao\b|gi\b|la\b|da\b|cua\b)[a-z0-9-]+){0,4}\s+(?:nao|gi)\b/.test(
      qOnlyNorm
    ) ||
    /\b(tac pham nao|bai tho nao|tap tho nao|truyen ngan nao|tieu thuyet nao|ca khuc nao|bai hat nao|bo phim nao|buc tranh nao|tuyen ngon|bai hich|ten tac pham|ten bai tho|ten bai hat|cuon sach nao|quyen sach nao)\b/.test(
      qOnlyNorm
    )
  ) {
    return "work";
  }

  if (
    /\b(o dau|noi nao|vung nao|vung dat nao|dia danh nao|dia phuong nao|tinh nao|thanh pho nao|tinh thanh nao|thi xa nao|huyen nao|quan nao|thu do nao|thu do cua|quoc gia nao|nuoc nao|dat nuoc nao|chau luc nao|vinh nao|dao nao|ban dao nao|quan dao nao|dinh nui nao|day nui nao|ngon nui nao|nui nao|vuon quoc gia nao|danh thang nao|di tich nao|co do nao|ho nao|thac nao|eo bien nao)\b/.test(
      qOnlyNorm
    ) ||
    /(?:^|[^\p{L}])(?:dòng sông|sông nào|con sông|biển nào|đại dương nào|vùng biển nào|nhà thờ nào|ngôi chùa nào|ngôi đền nào)(?:$|[^\p{L}])/iu.test(
      qLower
    )
  ) {
    return "place";
  }

  return "general";
}

function inferEntityTypeFromCandidate(candidate: string): QuestionEntityType {
  const clean = String(candidate ?? "").trim();
  if (!clean) return "general";
  const norm = stripAccentsLower(clean);
  if (/^\d+(?:[.,]\d+)?\s*%$/.test(clean)) return "percent";
  if (/^\d+(?:[.,]\d+)?\s*[:/]\s*\d+(?:[.,]\d+)?$/.test(clean) || /^0[.,]\d+$/.test(clean)) {
    return "ratio";
  }
  if (/\bthe ky\b/.test(norm)) return "century";
  if (/^-?\d{3,4}(?:\s*(?:tcn|scn))?$/i.test(clean) || /\bnam\s+\d{3,4}\b/.test(norm)) {
    return "year";
  }
  if (
    /^\d+(?:[.,]\d+)?(?:\s*(?:ngay|thang|nam|gio|phut|giay|km|m|cm|mm|kg|g|mol|do|nguoi|lan))?$/i.test(
      norm
    )
  ) {
    return "number";
  }
  return "general";
}

/**
 * Enforces strict semantic entity compatibility between a question's `QuestionEntityType`
 * and a candidate answer (and optionally the source question that produced that candidate).
 */
export function isCandidateCompatibleWithEntity(
  entityType: QuestionEntityType,
  candidate: string,
  candidateQuestionText?: string
): boolean {
  const clean = String(candidate ?? "").trim();
  if (!clean) return false;
  const norm = stripAccentsLower(clean);

  if (
    entityType === "percent" ||
    entityType === "ratio" ||
    entityType === "century" ||
    entityType === "year" ||
    entityType === "number"
  ) {
    if (candidateQuestionText) {
      const candQType = classifyQuestionEntityType(candidateQuestionText);
      if (candQType !== "general" && candQType !== entityType) {
        return false;
      }
    }
    return isCandidateCompatibleWithKind(entityType, clean);
  }

  if (!isCandidateCompatibleWithKind("text", clean)) {
    return false;
  }

  if (candidateQuestionText) {
    const candQType = classifyQuestionEntityType(candidateQuestionText);
    if (candQType !== "general" && candQType !== entityType) {
      return false;
    }
  }

  const looksCenturyOrYear =
    /^(?:nam\s+|the ky\s+)?\d{1,4}(?:\s*(?:tcn|scn))?$/i.test(norm) ||
    /^the ky\s+(?:[ivxlcdm]+|\d{1,2})$/i.test(norm);

  switch (entityType) {
    case "person": {
      if (looksCenturyOrYear) return false;
      if (
        /^(?:song|bien|vinh|chau|tinh|thanh pho|thu do|nui|dinh|day|ho|thac|dao|quan dao|ban dao|vuon quoc gia|co do)\s+/.test(
          norm
        )
      ) {
        return false;
      }
      if (
        /^(?:dinh luat|dinh ly|he thuc|phuong trinh|chien dich|chien thang|hiep dinh|cach mang|khoi nghia|bieu do|phuong phap|thien kien|hieu ung|axit|bazo|muoi|kim loai|phi kim|the tho|the ky|nam|quy luat|nguyen ly|chinh sach|he thong|mo hinh|phan ung|co che|qua trinh|loai|benh|vitamin|tieng)\b/.test(
          norm
        )
      ) {
        return false;
      }
      if (
        /^(?:luc bat|song that luc bat|that ngon|that ngon bat cu|tho tu do|ngu ngon|quang hop|ho hap|dien kinh|boi loi|bong da|ban sung|cau long|cu ta|vo thuat|the duc dung cu|tu su|bieu cam|nghi luan|mieu ta|thuyet minh|nhan hoa|an du|so sanh|hoan du|diep ngu|truyen kieu|binh ngo dai cao|tat den|so do|vo nhat|rung xa nu|chiec thuyen ngoai xa|nam quoc son ha|viet bac|tay tien|ai da dat ten cho dong song|nguoi lai do song da|oxy|hydro|nito|cacbon|sat|dong|nhom|natri|clo|heli|luu huynh|kem|bac|vang|nuoc|h2o|co2|o2|nacl|unesco|unicef|asean|who|wto|fifa|ioc|ha noi|da nang|hue|viet nam|phap|nhat ban|hoa ky|trung quoc|thai binh duong|dai tay duong)$/.test(
          norm
        )
      ) {
        return false;
      }
      return true;
    }
    case "place": {
      if (looksCenturyOrYear) return false;
      if (
        /^(?:dinh luat|dinh ly|phuong trinh|axit|bazo|muoi|nguyen to|kim loai|the tho|luc bat|song that luc bat|phuong phap|thien kien|hieu ung|vitamin|benh|chu tich|thu tuong|tong thong|vua|danh tuong|nha tho|nha van|nha vat ly|bac ho)\b/.test(
          norm
        )
      ) {
        return false;
      }
      return true;
    }
    case "work": {
      if (looksCenturyOrYear) return false;
      if (
        /^(?:song|bien|vinh|chau|tinh|dinh nui|day nui|axit|bazo|muoi|kim loai|vitamin|dien kinh|boi loi|bong da|ban sung|the ky|nam)\b/.test(
          norm
        ) ||
        /^(?:oxy|hydro|nito|cacbon|sat|dong|nhom|natri|clo|ha noi|viet nam|phap|nhat ban|luc bat|song that luc bat)$/.test(
          norm
        )
      ) {
        return false;
      }
      return true;
    }
    case "chemical": {
      if (looksCenturyOrYear) return false;
      if (
        /^(?:song|bien|vinh|chau|tinh|thanh pho|chien dich|chien thang|hiep dinh|cach mang|khoi nghia|dinh luat|dinh ly|the tho|luc bat|song that luc bat|dien kinh|boi loi|bong da|ban sung|the ky|nam)\b/.test(
          norm
        ) ||
        /^(?:ha noi|viet nam|nguyen du|ho chi minh|tran hung dao|truyen kieu|tat den)$/.test(norm)
      ) {
        return false;
      }
      return true;
    }
    case "general":
      return true;
  }
}

export function isCandidateCompatibleWithKind(
  kind: ExpectedAnswerKind,
  candidate: string
): boolean {
  const clean = String(candidate ?? "").trim();
  if (!clean) return false;
  const norm = stripAccentsLower(clean);
  const pureNumeric = /^\d+(?:[.,]\d+)?$/.test(clean);
  const hasAnyDigit = /\d/.test(clean);
  const looksPercent = /^\d+(?:[.,]\d+)?\s*%$/.test(clean);
  const looksRatio =
    /^\d+(?:[.,]\d+)?\s*[:/]\s*\d+(?:[.,]\d+)?$/.test(clean) ||
    looksPercent ||
    /^0[.,]\d+$/.test(clean);

  switch (kind) {
    case "percent":
      return looksPercent || pureNumeric;
    case "ratio":
      return looksRatio || pureNumeric;
    case "century":
      return /\bthe ky\b/.test(norm) || /^(?:[ivxlcdm]+|\d{1,2})$/i.test(clean);
    case "year":
      return /^-?\d{3,4}(?:\s*(?:tcn|scn))?$/i.test(clean) || /\bnam\s+\d{3,4}\b/.test(norm);
    case "number":
      return hasAnyDigit && clean.length <= 28;
    case "text":
      // Asking for text/word/entity: reject pure standalone numbers, percentages, or fractions
      return !pureNumeric && !looksPercent && !looksRatio;
  }
}

function inferBlindNumericOrYearGuess(
  qLower: string,
  qNorm: string,
  isAllowed: (cand: string) => boolean,
  rng: () => number,
  expectedKind?: ExpectedAnswerKind
): string | null {
  const kind = expectedKind ?? inferExpectedAnswerKind(qLower, qNorm);

  if (kind === "century") {
    const centuries = /\b(hien dai|cach mang|the chien|cong nghe|internet|may tinh|vu tru)\b/.test(qNorm)
      ? ["Thế kỷ 19", "Thế kỷ 20", "Thế kỷ 21", "Thế kỷ 18"]
      : /\b(nha ly|nha tran|nha le|phong kien|co dai|trung dai)\b/.test(qNorm)
      ? ["Thế kỷ 11", "Thế kỷ 13", "Thế kỷ 15", "Thế kỷ 17", "Thế kỷ 18"]
      : ["Thế kỷ 18", "Thế kỷ 19", "Thế kỷ 20", "Thế kỷ 17", "Thế kỷ 16"];
    const valid = centuries.filter(isAllowed);
    if (valid.length > 0) return valid[Math.floor(rng() * valid.length)];
  }

  if (kind === "year") {
    let yearPool: string[];
    if (/\b(phap|dien bien|viet minh|cach mang thang tam|khang chien chong phap)\b/.test(qNorm)) {
      yearPool = ["1945", "1946", "1947", "1950", "1951", "1953", "1954", "1930", "1941"];
    } else if (/\b(my|thong nhat|paris|tet mau than|giai phong)\b/.test(qNorm)) {
      yearPool = ["1960", "1964", "1968", "1972", "1973", "1975", "1965", "1959"];
    } else if (/\b(internet|may tinh|ai|tri tue nhan tao|cong nghe|dien thoai|vu tru|ve tinh)\b/.test(qNorm)) {
      yearPool = ["1936", "1946", "1950", "1957", "1969", "1971", "1981", "1989", "1991", "1995", "2001", "2007"];
    } else if (/\b(the chien|chien tranh the gioi)\b/.test(qNorm)) {
      yearPool = ["1914", "1917", "1918", "1939", "1941", "1943", "1944", "1945"];
    } else if (/\b(nha ly|nha tran|nha le|nha nguyen|bach dang|lam son|dong da|quang trung)\b/.test(qNorm)) {
      yearPool = ["938", "981", "1010", "1075", "1225", "1288", "1418", "1428", "1789", "1802"];
    } else if (/\b(doi moi|asean|wto|lien hop quoc|unesco)\b/.test(qNorm)) {
      yearPool = ["1945", "1946", "1967", "1977", "1986", "1995", "2007", "1997"];
    } else {
      yearPool = ["1945", "1954", "1968", "1975", "1986", "1995", "1930", "1960", "1858", "1911", "2000"];
    }
    const valid = yearPool.filter(isAllowed);
    if (valid.length > 0) return valid[Math.floor(rng() * valid.length)];
  }

  if (kind === "percent") {
    const pctPool = ["20%", "25%", "30%", "40%", "50%", "60%", "70%", "75%", "80%"];
    const valid = pctPool.filter(isAllowed);
    if (valid.length > 0) return valid[Math.floor(rng() * valid.length)];
  }

  if (kind === "ratio") {
    const ratioPool = ["1:2", "2:3", "1:3", "3:4", "1/2", "1/3", "2/3", "3/4", "2/5", "25%", "50%"];
    const valid = ratioPool.filter(isAllowed);
    if (valid.length > 0) return valid[Math.floor(rng() * valid.length)];
  }

  const arith = /(\d+(?:[.,]\d+)?)\s*([+\-x*÷:/])\s*(\d+(?:[.,]\d+)?)/.exec(qLower);
  if (arith) {
    const a = Number(arith[1].replace(",", "."));
    const op = arith[2];
    const b = Number(arith[3].replace(",", "."));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const approx =
        op === "+" ? a + b : op === "-" ? a - b : op === "x" || op === "*" ? a * b : b !== 0 ? a / b : a;
      if (Number.isFinite(approx)) {
        const offsets = [-2, -1, 1, 2, -3, 3, -5, 5];
        for (const off of offsets) {
          const cand = Number.isInteger(approx) ? String(Math.round(approx + off)) : (approx + off * 0.5).toFixed(1);
          if (isAllowed(cand)) return cand;
        }
      }
    }
  }

  if (kind === "number" || /\b(co bao nhieu|co may|gom bao nhieu|bao nhieu)\b/.test(qNorm)) {
    const countPool = /\b(tinh|thanh pho)\b/.test(qNorm)
      ? ["34", "58", "61", "63", "64"]
      : /\b(hanh tinh|he mat troi)\b/.test(qNorm)
      ? ["7", "8", "9"]
      : /\b(thanh vien|quoc gia)\b/.test(qNorm)
      ? ["10", "11", "27", "193"]
      : ["2", "3", "4", "5", "6", "7", "8", "10", "12", "15", "18", "20", "24", "25", "30", "36", "45", "50"];
    const valid = countPool.filter(isAllowed);
    if (valid.length > 0) return valid[Math.floor(rng() * valid.length)];
  }

  return null;
}

const ANSWER_POLITE_PREFIX_RE = /^(?:dạ\s+|thưa\s+(?:anh|chị|mc)\s+|em\s+xin\s+trả\s+lời(?:\s+là)?\s+|câu\s+trả\s+lời\s+(?:của\s+em\s+)?(?:là\s+)?|đáp\s+án\s+(?:của\s+em\s+)?(?:là\s+)?|là\s+)/i;
const ANSWER_POLITE_SUFFIX_RE = /(?:\s+(?:ạ|nha|nhé|thôi\s+ạ|đó\s+ạ))+$/i;
const ANSWER_CATEGORY_PREFIX_RE =
  /^(?:màu|số|chữ|năm|tháng|ngày|thế\s+kỷ|nguyên\s+lý|định\s+luật|hiệu\s+ứng|phương\s+pháp|chiến\s+lược|mô\s+hình|thuyết|quy\s+luật|chỉ\s+số|tỷ\s+lệ|đơn\s+vị|hành\s+tinh|quốc\s+gia|nước|tỉnh|thành\s+phố|sông|biển|hồ|núi|người|nhà|ông|bà|vua|chủ\s+tịch|bác|hãng|công\s+ty|tập\s+đoàn)\s+/i;

function extractAnswerMatchVariants(raw: string): string[] {
  const base = String(raw ?? "").trim();
  if (!base) return [];
  const rawPieces = new Set<string>([base]);

  // Extract & strip parenthetical aliases e.g. "Bạc (Ag)" -> "Bạc" and "Ag"
  const withoutParens = base.replace(/\s*[\(\[][^\)\]]{1,48}[\)\]]/g, " ").replace(/\s+/g, " ").trim();
  if (withoutParens) rawPieces.add(withoutParens);
  for (const m of base.matchAll(/[\(\[]([^\)\]]{1,36})[\)\]]/g)) {
    const inner = m[1].trim();
    if (
      inner &&
      inner.split(/\s+/).length <= 4 &&
      !/^(?:không|trừ|ngoài|chỉ|viết\s+tắt|tức|ví\s+dụ)/i.test(inner)
    ) {
      rawPieces.add(inner);
    }
  }

  // Split explicit slash/pipe separator aliases e.g. "Quang Trung / Nguyễn Huệ" (only spaced slash)
  for (const piece of Array.from(rawPieces)) {
    if (/\s+\/\s+|\s*\|\s*|\s*;\s*/.test(piece)) {
      for (const part of piece.split(/\s+\/\s+|\s*\|\s*|\s*;\s*/)) {
        const clean = part.trim();
        if (clean) rawPieces.add(clean);
      }
    }
  }

  const normalizedSet = new Set<string>();
  for (const piece of rawPieces) {
    // Normalize thousand separators ("1.000.000" -> "1000000") before normalizeAnswer turns "." into space
    const numSqueezed = piece.replace(/(\d)[.,](?=\d{3}(?:\b|[.,]))/g, "$1").replace(/(\d)[.,](\d{3})\b/g, "$1$2");
    let stripPolite = numSqueezed.replace(ANSWER_POLITE_SUFFIX_RE, "").trim();
    for (let pass = 0; pass < 3; pass++) {
      const next = stripPolite.replace(ANSWER_POLITE_PREFIX_RE, "").trim();
      if (next === stripPolite) break;
      stripPolite = next;
    }
    for (const candidate of [numSqueezed, stripPolite]) {
      const norm = normalizeAnswer(candidate);
      if (!norm) continue;
      normalizedSet.add(norm);
      const noCat = norm.replace(ANSWER_CATEGORY_PREFIX_RE, "").trim();
      if (noCat && noCat !== norm && noCat.length >= 2) {
        normalizedSet.add(noCat);
      }
    }
  }
  return Array.from(normalizedSet);
}

/**
 * Compares a contestant's blind guess against an official answer key (AutoJudge post-check).
 */
export function isBlindAnswerCorrect(
  guess: string,
  correctAnswer: string,
  acceptedAnswers?: string[]
): boolean {
  const guessVariants = extractAnswerMatchVariants(guess);
  if (guessVariants.length === 0) return false;
  const compactSeq = (norm: string) => {
    const squeezed = norm.replace(/[\s\-.,]+/g, "");
    return /^(?:[a-f]{3,6}|[1-6]{3,6})$/.test(squeezed) ? squeezed : norm;
  };
  const guessCompacts = new Set(guessVariants.map(compactSeq));
  const candidateVariants = [correctAnswer, ...(acceptedAnswers ?? [])]
    .flatMap((c) => extractAnswerMatchVariants(String(c ?? "")))
    .filter(Boolean);
  return candidateVariants.some(
    (c) => guessVariants.includes(c) || guessCompacts.has(compactSeq(c))
  );
}

export interface VcnvKeywordLengthCheck {
  isMismatch: boolean;
  spokenLength: number;
  expectedLength: number;
  unitLabel: "chữ cái" | "ký tự" | "chữ số";
}

/**
 * Checks whether a contestant's CNV keyword matches the exact character/letter/digit count
 * required by the VCNV board.
 */
export function evaluateVcnvKeywordLengthMismatch(
  spokenKeyword: string,
  officialKeyword: string,
  officialDeclaredLength?: number
): VcnvKeywordLengthCheck {
  const spokenClean = cleanVcnvWord(spokenKeyword);
  const officialClean = cleanVcnvWord(officialKeyword);
  const expectedLength =
    officialDeclaredLength && officialDeclaredLength > 0
      ? officialDeclaredLength
      : officialClean.length;
  const spokenLength = spokenClean.length;
  const hasDigits = /\d/.test(officialClean);
  const hasLetters = /[a-zA-ZÀ-ỹà-ỹ]/.test(officialClean);
  const hasSymbols = /[^a-zA-Z0-9À-ỹà-ỹ]/.test(officialClean);
  const unitLabel: "chữ cái" | "ký tự" | "chữ số" =
    hasDigits && !hasLetters && !hasSymbols
      ? "chữ số"
      : hasDigits || hasSymbols
      ? "ký tự"
      : "chữ cái";
  return {
    isMismatch: expectedLength > 0 && spokenLength !== expectedLength,
    spokenLength,
    expectedLength,
    unitLabel,
  };
}

/**
 * Explicit AutoJudge boundary: grades a contestant's blind answer against the official answer key
 * ONLY AFTER blind contestant reasoning has already completed.
 */
export function autoJudgeBotAnswer(
  guess: string,
  correctAnswer: string,
  acceptedAnswers?: string[]
): boolean {
  return isBlindAnswerCorrect(guess, correctAnswer, acceptedAnswers);
}

const NON_ANSWER_EXCUSE_RE =
  /^(?:bo qua|thoi bo qua|cau nay em xin bo qua|em xin bo qua|em quen|em khong nho|em chiu|cho qua|em khong chac|em chua nho|em chua ro|khong biet|chua ro|nhuong)\b/i;

function isNonAnswerExcuseText(text?: string | null): boolean {
  const clean = String(text ?? "").trim();
  if (!clean) return true;
  return NON_ANSWER_EXCUSE_RE.test(stripAccentsLower(clean));
}

/**
 * Pure Contestant-Blind Inference Engine:
 * NEVER receives `correctAnswer`! Generates plausible, domain-relevant, non-duplicate guesses
 * strictly from visible question text, visible subject (when shown), VCNV letter counts, and
 * prior public guesses (`forbiddenAnswers`).
 */
export function generateBlindContestantGuess(opts: BlindGuessOptions): string {
  const rng = opts.rng ?? Math.random;
  const isEasyOrMediumTier =
    opts.difficultyTier === "trivial" ||
    opts.difficultyTier === "easy" ||
    opts.difficultyTier === "medium";
  const allowSkip =
    opts.allowSkip !== false &&
    !opts.forceConcreteGuess &&
    !opts.veDichOwnerMode &&
    !isEasyOrMediumTier;
  const resolvedSkipChance = opts.skipChance ?? getRulesetSkipProbabilityFactor(opts.rulesetId);
  const skipPhrase = () => {
    const skips = [
      "Câu này em xin bỏ qua ạ!",
      "Bỏ qua ạ!",
      "Em chưa nhớ ra ạ!",
      "Em không nhớ ạ!",
      "Em chịu ạ!",
      "Cho qua ạ!",
    ];
    return skips[Math.floor(rng() * skips.length)];
  };
  const hesitantBlankOral = () => {
    const blanks =
      opts.allowSkip === false || opts.veDichOwnerMode
        ? ["Em không chắc lắm ạ!", "Em chưa nhớ chính xác!", "Em chưa rõ lắm ạ!"]
        : ["Em chưa nhớ ra ạ!", "Em không chắc lắm ạ!", "Em chịu câu này ạ!"];
    return blanks[Math.floor(rng() * blanks.length)];
  };

  const qRaw = String(opts.questionText ?? "");
  const qLower = qRaw.toLowerCase();
  const visibleCombined = [opts.visibleSubject, qRaw].filter(Boolean).join(" ");
  const qNorm = stripAccentsLower(visibleCombined);
  const currentEntityType: QuestionEntityType =
    opts.entityType ?? classifyQuestionEntityType(qRaw, opts.visibleSubject);

  const forbiddenNorm = new Set<string>(
    (opts.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
  );
  const priorMismatchedNorm = new Set<string>(
    (opts.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== currentEntityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );
  const isAllowed = (cand: string): boolean => {
    const n = normalizeAnswer(cand);
    return Boolean(n) && !forbiddenNorm.has(n) && !priorMismatchedNorm.has(n);
  };

  if (opts.aiShouldPass && !opts.forceConcreteGuess) {
    if (opts.mode === "oral") {
      return opts.veDichOwnerMode || opts.allowSkip === false
        ? hesitantBlankOral()
        : skipPhrase();
    }
    return "";
  }

  const pickNonMatching = (candidates: string[]): string | null => {
    const filtered = candidates.filter((c) => isAllowed(c));
    if (filtered.length === 0) return null;
    if (allowSkip && opts.mode === "oral" && rng() < resolvedSkipChance) {
      return skipPhrase();
    }
    return filtered[Math.floor(rng() * filtered.length)];
  };

  const qVisibleNorm = qNorm;
  const visibleSubjNorm = stripAccentsLower(String(opts.visibleSubject ?? ""));
  const subjIsMgmtEcon = /\b(kinh te|quan tri|quan ly|marketing|tai chinh|ke toan|kinh doanh|thuong mai)\b/.test(visibleSubjNorm);
  const unambiguousMgmtHit = /\b(quan tri|quan ly|marketing|tai chinh|ke toan|kinh doanh|kinh te|doanh nghiep|co cau|bo may|phan quyen|hoach dinh|cay quyet dinh|nut quyet dinh|hoa von|dinh phi|bien phi|cung cau|wald|maximin|maximax)\b/.test(
    qVisibleNorm
  );
  const mgmtEconMatches = qNorm.match(
    /\b(lanh dao|nha quan tri|nha quan ly|thi truong|khach hang|nhan su|su kien ngau nhien|gia ban|loi nhuan|doanh thu|nang suat|khau hao|dinh tinh|dinh luong)\b/g
  );
  const isManagementOrEconQ =
    subjIsMgmtEcon || unambiguousMgmtHit || new Set(mgmtEconMatches ?? []).size >= 2;

  // 0. VCNV Mode: Match visible letter count & topic strictly without peeking at hidden keyword/rows
  if (opts.mode === "vcnv") {
    const targetLen = opts.vcnvTargetLength && opts.vcnvTargetLength > 0 ? opts.vcnvTargetLength : 0;
    const forbiddenClean = new Set<string>();
    for (const f of opts.forbiddenAnswers ?? []) {
      const cf = cleanVcnvWord(f);
      if (cf) forbiddenClean.add(cf);
    }
    for (const ow of opts.vcnvOpenedWords ?? []) {
      const cf = cleanVcnvWord(ow);
      if (cf) forbiddenClean.add(cf);
    }

    const qTokens = new Set(qNorm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2));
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
      const score = baseScore + (domainMatch ? 45 : 0) + overlap * 16;
      const existing = tagged.get(cleaned);
      if (!existing || score > existing.topicScore) {
        tagged.set(cleaned, { raw: raw.trim().toUpperCase(), domainMatch, topicScore: score });
      }
    };

    if (isManagementOrEconQ) {
      for (const w of MANAGEMENT_VCNV_DISTRACTORS) addCandidate(w, true, 38);
      for (const w of RESEARCH_METHOD_DISTRACTORS) addCandidate(w, true, 32);
    }
    const domainListMatchesTopic = !isManagementOrEconQ || opts.domain !== "hieu_biet_chung";
    for (const w of VCNV_DOMAIN_DISTRACTORS[opts.domain] ?? []) {
      addCandidate(w, domainListMatchesTopic, domainListMatchesTopic ? 26 : 2);
    }
    for (const w of FALLBACK_DOMAIN_DISTRACTORS[opts.domain] ?? []) {
      addCandidate(w, domainListMatchesTopic, domainListMatchesTopic ? 20 : 2);
    }
    for (const item of opts.pool ?? []) {
      const itemNorm = normalizeAnswer(item.text);
      if (priorMismatchedNorm.has(itemNorm)) continue;
      const itemEntityType: QuestionEntityType =
        item.entityType ??
        (item.questionText
          ? classifyQuestionEntityType(item.questionText)
          : inferEntityTypeFromCandidate(item.text));
      if (
        currentEntityType !== "general" &&
        (itemEntityType !== currentEntityType ||
          !isCandidateCompatibleWithEntity(currentEntityType, item.text, item.questionText))
      ) {
        continue;
      }
      const itemOk = !isManagementOrEconQ || item.domain !== "hieu_biet_chung";
      addCandidate(item.text, item.domain === opts.domain && itemOk, item.domain === opts.domain ? 20 : 3);
    }

    const entries = Array.from(tagged.values()).map((entry) => ({
      ...entry,
      diffLen: targetLen > 0 ? Math.abs(cleanVcnvWord(entry.raw).length - targetLen) : 0,
    }));

    const pickRanked = (list: typeof entries): string | null => {
      if (list.length === 0) return null;
      const sorted = [...list].sort((a, b) => b.topicScore - a.topicScore);
      const topDomain = sorted.filter((e) => e.domainMatch);
      const basePool = topDomain.length >= 1 ? topDomain : sorted;
      const topScore = basePool[0].topicScore;
      const tightPool = basePool.filter((e) => e.topicScore >= topScore - 20).slice(0, 8);
      return tightPool[Math.floor(rng() * tightPool.length)].raw;
    };

    if (targetLen <= 0) {
      return pickRanked(entries) ?? "";
    }
    const exactLen = entries.filter((e) => e.diffLen === 0);
    const near1Len = entries.filter((e) => e.diffLen === 1);
    const near2Len = entries.filter((e) => e.diffLen === 2);
    const isHighDiff = opts.difficultyTier === "hard" || opts.difficultyTier === "extreme";

    if (isHighDiff) {
      const offCountChance = opts.difficultyTier === "extreme" ? 0.34 : 0.24;
      if (exactLen.length === 0 || (rng() < offCountChance && (near1Len.length > 0 || near2Len.length > 0))) {
        const pickedNear = pickRanked(near1Len.length > 0 ? near1Len : near2Len);
        if (pickedNear) return pickedNear;
      }
      const pickedExact = pickRanked(exactLen);
      if (pickedExact) return pickedExact;
    } else {
      const pickedExact = pickRanked(exactLen);
      if (pickedExact) return pickedExact;
      // Cross-domain exact letter count scan before loosening character count at easy/medium tiers
      for (const domList of Object.values(VCNV_DOMAIN_DISTRACTORS)) {
        for (const w of domList) addCandidate(w, false, 1);
      }
      const crossExact = Array.from(tagged.values())
        .map((entry) => ({
          ...entry,
          diffLen: targetLen > 0 ? Math.abs(cleanVcnvWord(entry.raw).length - targetLen) : 0,
        }))
        .filter((e) => e.diffLen === 0);
      const pickedCross = pickRanked(crossExact);
      if (pickedCross) return pickedCross;
      const pickedNear = pickRanked(near1Len) ?? pickRanked(near2Len);
      if (pickedNear) return pickedNear;
    }
    return "";
  }

  // 1. Prompt-only Question Entity & Semantic Classification (ZERO peeking at correctAnswer!)
  if (qNorm) {
    const isOrderingQ =
      /\b(sap xep|thu tu|theo trinh tu|trinh tu|lan luot|xep cac|ghep cac|cac buoc|cac o|tu be den lon|tu lon den be|tu truoc den sau|theo chieu)\b/.test(
        qNorm
      );
    const isSelectionOrImageFilterQ =
      /\b(hinh nao|nhung hinh nao|cac hinh nao|hinh anh nao|anh nao|nhung anh nao|o nao|nhung o nao|phuong an nao|dap an nao|chon cac|loc cac|loc ra|chi ra)\b/.test(
        qNorm
      ) &&
      (/\b(hinh|anh|o|phuong an|dap an|muc|a\s*,\s*b|1\s*,\s*2)\b/.test(qNorm) || opts.mode === "tangToc");

    if (isOrderingQ || isSelectionOrImageFilterQ) {
      let tokens = extractVisibleOrderingTokens(qRaw);
      if (tokens.length < 2) {
        const { count, prefersNumbers } = inferOrderingCountAndKind(qNorm);
        tokens = prefersNumbers
          ? Array.from({ length: count }, (_, i) => String(i + 1))
          : Array.from({ length: Math.min(26, count) }, (_, i) => String.fromCharCode(65 + i));
      }
      const sep = qRaw.includes("-") ? "-" : isSelectionOrImageFilterQ ? ", " : "";
      if (isOrderingQ) {
        for (let attempt = 0; attempt < 12; attempt++) {
          const shuffled = [...tokens];
          for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
          }
          const cand = shuffled.join(sep);
          if (isAllowed(cand)) return cand;
        }
        return [...tokens].reverse().join(sep);
      } else {
        // Image filtering / multi-or-single choice: strictly return letter(s) or index(es) from tokens
        const isPlural = /\b(nhung|cac)\b/.test(qNorm);
        const candidates: string[] = [];
        if (!isPlural) {
          candidates.push(...tokens);
        }
        for (let i = 0; i < tokens.length; i++) {
          for (let j = i + 1; j < tokens.length; j++) {
            candidates.push(`${tokens[i]}${sep}${tokens[j]}`);
          }
        }
        if (tokens.length >= 3) {
          candidates.push(`${tokens[0]}${sep}${tokens[1]}${sep}${tokens[2]}`);
          candidates.push(`${tokens[0]}${sep}${tokens[2]}${sep}${tokens[3] ?? tokens[1]}`);
        }
        const picked = pickNonMatching(candidates);
        if (picked) return picked;
        return tokens[0];
      }
    }

    if (/\b(dung hay sai|nhan dinh.*dung hay sai|la dung hay sai)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Đúng", "Sai"]);
      if (picked) return picked;
      return "Đúng";
    }

    const isYesNoQ =
      !/\b(bao nhieu|la gi|nhung gi|cai gi|nguoi nao|ai la|o dau|khi nao|nam nao|tai sao|vi sao|the nao)\b/.test(
        qNorm
      ) &&
      (/\b(dung khong|phai khong|co dung khong|co phai.*khong)\s*\??$/.test(qNorm) ||
        /\bco\b[^?.!]{2,90}\bkhong\s*\??$/.test(qNorm));
    if (isYesNoQ) {
      const picked = pickNonMatching(["Có", "Không"]);
      if (picked) return picked;
      return "Không";
    }

    // Extract explicit inline choices such as "(Nút quyết định hay Nút sự kiện ngẫu nhiên)" or "(A, B hay C)"
    const parenChoiceMatch = /\(([^()]{4,140})\)\s*[?.!]*$/.exec(qRaw.trim());
    if (parenChoiceMatch) {
      const inner = parenChoiceMatch[1].trim();
      const rawOpts = inner
        .split(/\s+(?:hay|hoặc)\s+|,\s*/i)
        .map((s) => s.trim().replace(/^[?;:.\s]+|[?;:.\s]+$/g, ""))
        .filter((s) => s.length >= 2 && s.length <= 64);
      if (rawOpts.length >= 2 && !rawOpts.every((o) => /^(?:có|không|đúng|sai)$/i.test(o))) {
        const picked = pickNonMatching(rawOpts);
        if (picked) return picked;
        return rawOpts[0];
      }
    }
    const inlineOrMatch = /\b(?:là|chọn|gồm|giữa)\s+([^?.!,;()]{2,45}?)\s+(?:hay|hoặc)\s+([^?.!,;()]{2,45}?)\s*[?.!]*$/i.exec(
      qRaw.trim()
    );
    if (inlineOrMatch) {
      const optA = inlineOrMatch[1].trim();
      const optB = inlineOrMatch[2].trim();
      if (optA.length >= 2 && optB.length >= 2 && !/^(?:có|không|đúng|sai)$/i.test(optA)) {
        const picked = pickNonMatching([optA, optB]);
        if (picked) return picked;
        return optA;
      }
    }

    const expectedKind = inferExpectedAnswerKind(qLower, qNorm);

    if (opts.aiDistractors && opts.aiDistractors.length > 0) {
      const compatibleAi = opts.aiDistractors.filter(
        (c) =>
          !isNonAnswerExcuseText(c) &&
          isCandidateCompatibleWithKind(expectedKind, c) &&
          isCandidateCompatibleWithEntity(currentEntityType, c)
      );
      const aiPicked = pickNonMatching(compatibleAi);
      if (aiPicked) return aiPicked;
    }

    if (expectedKind !== "text") {
      const hasPool = Boolean(opts.pool && opts.pool.length > 0);
      if (!(hasPool && expectedKind === "number" && !/(\d+(?:[.,]\d+)?)\s*([+\-x*÷:/])\s*(\d+(?:[.,]\d+)?)/.test(qLower))) {
        const inferredEarly = inferBlindNumericOrYearGuess(qLower, qNorm, isAllowed, rng, expectedKind);
        if (inferredEarly) {
          return inferredEarly;
        }
      }
    }

    if (/\b(hoa von|dinh phi|bien phi|chi phi|gia ban|san luong|loi nhuan|doanh thu)\b/.test(qNorm)) {
      const econPicked = pickNonMatching([
        "Biến phí đơn vị",
        "Định phí",
        "Chi phí biến đổi",
        "Chi phí cố định",
        "Giá bán đơn vị",
        "Doanh thu hòa vốn",
        "Lợi nhuận gộp",
      ]);
      if (econPicked) return econPicked;
    }

    if (/\b(bieu do|do thi)\b/.test(qNorm)) {
      if (/\b(bieu thi|the hien|muc dich|dung de|phan anh)\b/.test(qNorm)) {
        const chartMeanings = [
          "Cơ cấu",
          "Tỉ lệ phần trăm",
          "Tốc độ tăng trưởng",
          "Quy mô và cơ cấu",
          "Số lượng tuyệt đối",
          "Sự biến động theo thời gian",
        ];
        const picked = pickNonMatching(chartMeanings);
        if (picked) return picked;
      }
      const chartTypes = [
        "Biểu đồ tròn",
        "Biểu đồ cột",
        "Biểu đồ đường",
        "Biểu đồ miền",
        "Biểu đồ kết hợp",
      ];
      const pickedType = pickNonMatching(chartTypes);
      if (pickedType) return pickedType;
    }

    for (const trap of PROMPT_MENTAL_RUT_TRAPS) {
      if (trap.pattern.test(qNorm)) {
        const picked = pickNonMatching(trap.options);
        if (picked) return picked;
      }
    }

    if (/\b(phuong phap nghien cuu|nghien cuu dinh tinh|cong dong truc tuyen|thu thap du lieu|phuong phap nao)\b/.test(qNorm) && isManagementOrEconQ) {
      const picked = pickNonMatching(RESEARCH_METHOD_DISTRACTORS);
      if (picked) return picked;
    }
    if (/\bphong cach\b/.test(qNorm) && /\b(lanh dao|quan ly|quan tri|nhan vien)\b/.test(qNorm)) {
      const picked = pickNonMatching(LEADERSHIP_STYLE_DISTRACTORS);
      if (picked) return picked;
    }
    if (isManagementOrEconQ && /\bky nang\b/.test(qNorm)) {
      const picked = pickNonMatching(["Kỹ năng kỹ thuật", "Kỹ năng nhân sự", "Kỹ năng tư duy", "Kỹ năng ra quyết định"]);
      if (picked) return picked;
    }
    if (isManagementOrEconQ && /\bchuc nang\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hoạch định", "Tổ chức", "Lãnh đạo", "Kiểm soát", "Phối hợp"]);
      if (picked) return picked;
    }
    if (/\btieu chuan ra quyet dinh\b|\bra quyet dinh\b/.test(qNorm) && /\b(wald|laplace|hurwicz|maximin|maximax|minimax)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Maximax", "Maximin", "Minimax", "Hurwicz", "Laplace"]);
      if (picked) return picked;
    }

    if (/\bthien kien\b/.test(qNorm) && /\b(thien kien gi|thien kien nao|goi la.*gi)\b/.test(qNorm)) {
      const picked = pickNonMatching([
        "Thiên kiến neo đậu",
        "Thiên kiến sẵn có",
        "Thiên kiến quá tự tin",
        "Thiên kiến nhận thức muộn",
        "Thiên kiến bầy đàn",
        "Thiên kiến khung",
      ]);
      if (picked) return picked;
    }
    if (/\bhieu ung\b/.test(qNorm) && /\b(hieu ung gi|hieu ung nao|goi la.*gi)\b/.test(qNorm)) {
      const picked = pickNonMatching([
        "Hiệu ứng hào quang",
        "Hiệu ứng mỏ neo",
        "Hiệu ứng đám đông",
        "Hiệu ứng cánh bướm",
        "Hiệu ứng Domino",
      ]);
      if (picked) return picked;
    }

    const asksForPerson =
      currentEntityType === "person" || matchesAsksForPerson(stripAccentsLower(qRaw));

    if (asksForPerson) {
      let personList = GENERAL_PERSON_DISTRACTORS;
      if (
        /\b(van dong vien|vdv|xa thu|cau thu|tay vot|ky luc gia|huan luyen vien|do vat|kiem si|cua ro|vo si|the thao|olympic|sea games|world cup|huy chuong|ban sung|dien kinh|boi loi|bong da|cau long|cu ta)\b/.test(
          qNorm
        )
      ) {
        personList = ATHLETE_PERSON_DISTRACTORS;
      } else if (isManagementOrEconQ || /\b(nha quan tri|nha quan ly|nha kinh te)\b/.test(qNorm)) {
        personList = MANAGEMENT_PERSON_DISTRACTORS;
      } else if (/\b(nha van|nha tho|tac pham|bai tho|truyen ngan|tieu thuyet|van hoc)\b/.test(qNorm)) {
        personList = LITERATURE_PERSON_DISTRACTORS;
      } else if (/\b(vi vua|danh tuong|hoang de|trieu dai|khoi nghia|chien thang|lich su viet nam)\b/.test(qNorm)) {
        personList = HISTORY_PERSON_DISTRACTORS;
      } else if (/\b(the gioi|phap|anh|my|nga|trung quoc|la ma|hy lap)\b/.test(qNorm) && opts.domain === "van_su") {
        personList = WORLD_HISTORY_PERSON_DISTRACTORS;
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

    if (
      currentEntityType === "work" ||
      /\b(tac pham nao|bai tho nao|truyen ngan nao|tieu thuyet nao|tuyen ngon|bai hich)\b/.test(qNorm)
    ) {
      const picked = pickNonMatching(LITERATURE_WORK_DISTRACTORS);
      if (picked) return picked;
    }
    if (/\b(chien dich nao|tran danh nao|chien thang nao|hiep dinh nao|su kien nao|khoi nghia nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(HISTORY_EVENT_DISTRACTORS);
      if (picked) return picked;
    }

    if (/\b(?:r-squared|r2|r bình phương|hệ số xác định|hồi quy|phương sai|độ lệch chuẩn|p-value|t-statistic|biến phụ thuộc|biến độc lập|sai số chuẩn|tứ phân vị|trung bình cộng|ngoại lai|phân phối dữ liệu|độ phân tán|trung vị)\b/iu.test(qLower)) {
      const picked = pickNonMatching(["Phương sai", "Độ lệch chuẩn", "Trung vị", "Mốt", "Khoảng biến thiên", "Hệ số tương quan r", "Giá trị p-value", "Sai số chuẩn"]);
      if (picked) return picked;
    }
    if (/\b(tam giac|duong tron|hinh hoc|truc tam|trong tam|phan giac|trung truc|dien tich|the tich|da giac)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Tam giác đều", "Hình thoi", "Hình thang cân", "Trọng tâm", "Trực tâm", "Đường trung trực", "Đường phân giác", "Định lý Pythagore"]);
      if (picked) return picked;
    }
    if (/\b(te bao|enzim|hocmon|nhiem sac the|nguyen phan|giam phan|phien ma|dich ma|adn|arn|quang hop|ho hap)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Quang hợp", "Hô hấp tế bào", "Nguyên phân", "Giảm phân", "Phiên mã", "Dịch mã", "Enzim", "Insulin", "ADN"]);
      if (picked) return picked;
    }
    if (/\b(dong nang|the nang|co nang|dong dien|tu truong|luc ma sat|song co|khuc xa|giao thoa)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Động năng", "Thế năng", "Cơ năng", "Công cơ học", "Cảm ứng điện từ", "Định luật Ôm", "Lực ma sát", "Sóng dừng"]);
      if (picked) return picked;
    }
    if (/\b(thuat toan|cau truc du lieu|giao thuc|mang may tinh|he dieu hanh|lap trinh|nhi phan)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Ngăn xếp", "Hàng đợi", "Cây nhị phân", "Tìm kiếm nhị phân", "QuickSort", "TCP/IP", "HTTP"]);
      if (picked) return picked;
    }
    if (/\b(lam phat|cung cau|chinh sach tien te|chinh sach tai khoa|gdp|gia tri thang du|quy luat gia tri)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Quy luật giá trị", "Quy luật cung - cầu", "Lạm phát", "Chính sách tài khóa", "Chính sách tiền tệ", "GDP danh nghĩa"]);
      if (picked) return picked;
    }

    if (/(?:^|[^\p{L}])(?:dòng sông|sông nào|con sông)(?:$|[^\p{L}])/iu.test(qLower)) {
      const picked = pickNonMatching(["Sông Hồng", "Sông Mê Kông", "Sông Đà", "Sông Mã", "Sông Hương", "Sông Nile", "Sông Amazon", "Sông Thames", "Sông Danube"]);
      if (picked) return picked;
    }
    if (/(?:^|[^\p{L}])(?:biển nào|đại dương nào|vùng biển nào)(?:$|[^\p{L}])/iu.test(qLower)) {
      const picked = pickNonMatching(["Thái Bình Dương", "Đại Tây Dương", "Ấn Độ Dương", "Bắc Băng Dương", "Biển Đông", "Địa Trung Hải", "Biển Đen"]);
      if (picked) return picked;
    }
    if (/\b(dinh nui|day nui|ngon nui)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Phan-xi-păng", "Trường Sơn", "Hoàng Liên Sơn", "Everest", "Ba Vì", "Ngọc Linh", "Phú Sĩ", "Andes", "Himalaya"]);
      if (picked) return picked;
    }
    if (/\b(thu do nao|thu do cua)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hà Nội", "Tokyo", "Paris", "London", "Washington D.C.", "Seoul", "Bangkok", "Bắc Kinh", "Berlin", "Roma", "Canberra", "Ottawa"]);
      if (picked) return picked;
    }
    if (/\b(quoc gia nao|nuoc nao|dat nuoc nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Việt Nam", "Nhật Bản", "Pháp", "Đức", "Hoa Kỳ", "Trung Quốc", "Hàn Quốc", "Thái Lan", "Ấn Độ", "Anh", "Nga", "Brazil"]);
      if (picked) return picked;
    }
    if (/\b(tinh nao|thanh pho nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hà Nội", "Đà Nẵng", "Huế", "Cần Thơ", "Hải Phòng", "Nghệ An", "Quảng Ninh", "Khánh Hòa", "Thanh Hóa", "Lâm Đồng", "Cà Mau"]);
      if (picked) return picked;
    }
    if (/\bchau luc nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Châu Á", "Châu Âu", "Châu Phi", "Châu Mỹ", "Châu Đại Dương", "Châu Nam Cực"]);
      if (picked) return picked;
    }
    if (currentEntityType === "place") {
      const picked = pickNonMatching(PLACE_DISTRACTORS);
      if (picked) return picked;
    }

    if (
      /\b(nguyen to nao|nguyen to hoa hoc|kim loai nao)\b/.test(qNorm) ||
      /(?:^|[^\p{L}])(?:chất khí nào|khí nào)(?:$|[^\p{L}])/iu.test(qLower)
    ) {
      const picked = pickNonMatching(["Oxy", "Hydro", "Nitơ", "Cacbon", "Sắt", "Đồng", "Nhôm", "Natri", "Clo", "Heli", "Lưu huỳnh", "Kẽm", "Bạc"]);
      if (picked) return picked;
    }
    if (
      (/\b(axit nao|hop chat nao|chat nao)\b/.test(qNorm) && opts.domain === "ly_hoa") ||
      currentEntityType === "chemical"
    ) {
      const picked = pickNonMatching(CHEMICAL_DISTRACTORS);
      if (picked) return picked;
    }
    if (/\b(don vi nao|don vi do)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Newton", "Joule", "Watt", "Volt", "Ampere", "Ohm", "Pascal", "Hertz", "Coulomb", "Tesla"]);
      if (picked) return picked;
    }
    if (/\bhanh tinh nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Sao Thủy", "Sao Kim", "Trái Đất", "Sao Hỏa", "Sao Mộc", "Sao Thổ", "Sao Thiên Vương", "Sao Hải Vương"]);
      if (picked) return picked;
    }
    if (/\bbao quan nao\b/.test(qNorm)) {
      const picked = pickNonMatching(["Ti thể", "Lục lạp", "Ribosome", "Nhân tế bào", "Bộ máy Golgi", "Lưới nội chất", "Không bào"]);
      if (picked) return picked;
    }
    if (/\b(hien tuong nao|dinh luat nao|nguyen ly nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Cảm ứng điện từ", "Khúc xạ ánh sáng", "Giao thoa sóng", "Phản xạ toàn phần", "Định luật Ôm", "Định luật Hooke", "Hiệu ứng quang điện"]);
      if (picked) return picked;
    }
    if (!isManagementOrEconQ && /\btrieu dai\b/.test(qNorm)) {
      const picked = pickNonMatching(["Nhà Lý", "Nhà Trần", "Nhà Lê sơ", "Nhà Nguyễn", "Nhà Đinh", "Nhà Tiền Lê", "Nhà Hồ", "Nhà Tây Sơn"]);
      if (picked) return picked;
    }

    // Expanded prompt-reading entity & question-focus matchers (avoid "ngáo / lạc đề" guesses)
    if (/\b(the tho|bieu dat|bien phap tu tu|nghe thuat|tu tu|ngoi ke)\b/.test(qNorm)) {
      const candidates = /\bthe tho\b/.test(qNorm)
        ? ["Lục bát", "Thất ngôn bát cú", "Song thất lục bát", "Thơ tự do", "Ngũ ngôn", "Thơ bốn chữ", "Thơ bảy chữ"]
        : /\b(bieu dat|ngoi ke)\b/.test(qNorm)
        ? ["Tự sự", "Biểu cảm", "Nghị luận", "Miêu tả", "Thuyết minh", "Ngôi thứ nhất", "Ngôi thứ ba"]
        : ["Nhân hóa", "Ẩn dụ", "So sánh", "Hoán dụ", "Điệp ngữ", "Nói quá", "Liệt kê", "Chơi chữ"];
      const picked = pickNonMatching(candidates);
      if (picked) return picked;
    }
    if (/\b(to chuc nao|to chuc quoc te|viet tat cua|viet tat|hiep hoi nao|lien minh nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["UNESCO", "UNICEF", "WHO", "WTO", "ASEAN", "APEC", "UNDP", "Liên Hợp Quốc", "FIFA", "IOC"]);
      if (picked) return picked;
    }
    if (/\b(tien te|don vi tien|dong tien)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Đô la Mỹ", "Euro", "Yên Nhật", "Bảng Anh", "Nhân dân tệ", "Won Hàn Quốc", "Việt Nam đồng", "Bạt Thái Lan", "Rúp Nga"]);
      if (picked) return picked;
    }
    if (/\b(ngon ngu nao|tieng nao|noi tieng gi|ngon ngu chinh thuc)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Tiếng Anh", "Tiếng Pháp", "Tiếng Tây Ban Nha", "Tiếng Trung", "Tiếng Bồ Đào Nha", "Tiếng Ả Rập", "Tiếng Đức", "Tiếng Nhật", "Tiếng Nga"]);
      if (picked) return picked;
    }
    if (
      currentEntityType === "general" &&
      /\b(mon the thao|olympic|sea games|world cup|giai dau)\b/.test(qNorm)
    ) {
      const picked = pickNonMatching(["Điền kinh", "Bơi lội", "Bóng đá", "Cầu lông", "Bắn súng", "Cử tạ", "Thể dục dụng cụ", "Taekwondo", "Bóng chuyền"]);
      if (picked) return picked;
    }
    if (/\b(nhac cu|di san|nghe thuat truyen thong|loai hinh|dan ca|hat nao)\b/.test(qNorm)) {
      const candidates = /\b(nhac cu)\b/.test(qNorm)
        ? ["Đàn bầu", "Đàn tranh", "Đàn nguyệt", "Đàn nhị", "Sáo trúc", "Cồng chiêng", "Trống đồng"]
        : ["Quan họ Bắc Ninh", "Ca trù", "Nhã nhạc cung đình Huế", "Cải lương", "Chèo", "Tuồng", "Đờn ca tài tử", "Hát xoan"];
      const picked = pickNonMatching(candidates);
      if (picked) return picked;
    }
    if (/\b(vuon quoc gia|danh thang|vinh nao|hang dong|di tich|co do)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Vịnh Hạ Long", "Phong Nha - Kẻ Bàng", "Cố đô Huế", "Phố cổ Hội An", "Thánh địa Mỹ Sơn", "Tràng An", "Cúc Phương", "Ba Bể", "Bái Tử Long"]);
      if (picked) return picked;
    }
    if (/\b(loai hoa|hoa gi|hoa nao|loai cay|cay nao|loai qua|qua nao|loai chim|dong vat|loai thu|loai ca|con gi)\b/.test(qNorm)) {
      const candidates = /\b(hoa gi|hoa nao|loai hoa|cay nao|loai cay|qua nao|loai qua)\b/.test(qNorm)
        ? ["Hoa sen", "Hoa phượng", "Hoa ban", "Hoa đào", "Cây tre", "Cây lúa", "Cây đa", "Cà phê", "Hồ tiêu"]
        : ["Sao la", "Voọc chà vá", "Sếu đầu đỏ", "Hổ Đông Dương", "Voi châu Á", "Cá heo", "Chim lạc", "Rùa hồ Gươm"];
      const picked = pickNonMatching(candidates);
      if (picked) return picked;
    }
    if (/\b(bo phan nao|co quan nao|tuyen nao|te bao mau|vitamin|benh nao|loai benh)\b/.test(qNorm)) {
      const candidates = /\bvitamin\b/.test(qNorm)
        ? ["Vitamin A", "Vitamin B1", "Vitamin C", "Vitamin D", "Vitamin E", "Vitamin K"]
        : /\bbenh\b/.test(qNorm)
        ? ["Sốt xuất huyết", "Bệnh tiểu đường", "Cúm mùa", "Viêm phổi", "Bệnh bướu cổ", "Thiếu máu"]
        : ["Gan", "Thận", "Phổi", "Tim", "Tuyến tụy", "Tuyến giáp", "Hồng cầu", "Bạch cầu", "Tiểu cầu"];
      const picked = pickNonMatching(candidates);
      if (picked) return picked;
    }
    if (/\b(tieng anh|english|dich sang|tu nao trong tieng anh)\b/.test(qNorm) && !/\bkhong phai\b/.test(qNorm)) {
      const picked = pickNonMatching(["Environment", "Ecosystem", "Democracy", "Technology", "Algorithm", "Photosynthesis", "Constitution", "Revolution"]);
      if (picked) return picked;
    }
    if (/\b(mau gi|mau sac|mau nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Màu đỏ", "Màu xanh lam", "Màu vàng", "Màu trắng", "Màu xanh lục", "Màu tím", "Màu cam"]);
      if (picked) return picked;
    }
    if (/\b(huong nao|phuong nao|phia nao)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Hướng Đông", "Hướng Tây", "Hướng Nam", "Hướng Bắc", "Đông Bắc", "Tây Bắc", "Đông Nam", "Tây Nam"]);
      if (picked) return picked;
    }
    if (/\b(dung hay sai|co hay khong|dung hay khong)\b/.test(qNorm)) {
      const picked = pickNonMatching(["Đúng", "Sai", "Có", "Không"]);
      if (picked) return picked;
    }

    if (!(opts.pool && opts.pool.length > 0)) {
      const inferredNum = inferBlindNumericOrYearGuess(qLower, qNorm, isAllowed, rng);
      if (inferredNum) {
        return inferredNum;
      }
    }
  }

  // 2. Public pool ONLY when >= 3 non-stopword content tokens overlap (with >= 2 strong 4+ char tokens), same domain, AND strict entity type agrees
  const VI_POOL_STOPWORDS = new Set([
    "nao", "cua", "cho", "voi", "trong", "khi", "tai", "sau", "truoc", "nhu", "the", "mot", "hai",
    "nhung", "cac", "nay", "kia", "day", "lam", "duoc", "nhieu", "ten", "goi", "viet", "nam",
    "nguoi", "nuoc", "hoc", "loai", "phan", "cau", "hoi", "dap", "tinh", "hinh", "chat", "ngay",
    "thang", "nam", "theo", "bang", "tu", "den", "qua", "ve", "thu", "chinh", "hien",
    "nhan", "phuong", "phat", "trien", "gioi", "quoc", "gia", "thuc",
    "cong", "thanh", "nha", "su", "van", "hoa", "sinh", "vat", "ly", "toan", "dia", "anh",
    "dau", "tien", "mang", "nhat", "lich", "huy", "chuong", "vang", "bac", "thao", "giai",
    "lan", "moi", "tung", "da", "se", "dang", "hon", "cung", "nhau", "khac", "rieng",
    "toan", "tuyen", "chi", "bai", "hay",
  ]);
  const expectedKind = inferExpectedAnswerKind(qLower, qNorm);
  const qAsksNumberOrYear = expectedKind !== "text";
  const numericFallbackForKind = (kind: ExpectedAnswerKind): string[] => {
    switch (kind) {
      case "percent":
        return ["20%", "25%", "40%", "50%", "75%"];
      case "ratio":
        return ["1:2", "2:3", "1/2", "3/4", "25%"];
      case "century":
        return ["Thế kỷ 18", "Thế kỷ 19", "Thế kỷ 20"];
      case "year":
        return ["1945", "1954", "1975", "1986"];
      default:
        return ["2", "3", "4", "10", "12", "20"];
    }
  };
  const qWords = new Set(
    qNorm.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !VI_POOL_STOPWORDS.has(w))
  );
  const scoredPool = (opts.pool ?? [])
    .map((p) => {
      if (!p.text || !isAllowed(p.text)) return null;
      if (!isCandidateCompatibleWithKind(expectedKind, p.text)) return null;
      const entryEntityType: QuestionEntityType =
        p.entityType ??
        (p.questionText
          ? classifyQuestionEntityType(p.questionText)
          : inferEntityTypeFromCandidate(p.text));
      if (entryEntityType !== currentEntityType) return null;
      if (!isCandidateCompatibleWithEntity(currentEntityType, p.text, p.questionText)) {
        return null;
      }
      const combinedSource = [p.questionText, p.text].filter(Boolean).join(" ");
      const pWords = new Set(
        stripAccentsLower(combinedSource)
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3 && !VI_POOL_STOPWORDS.has(w))
      );
      let strongOverlap = 0;
      let totalOverlap = 0;
      for (const pw of pWords) {
        if (qWords.has(pw)) {
          totalOverlap += 1;
          if (pw.length >= 4) strongOverlap += 1;
        }
      }
      const sameDomain = p.domain === opts.domain;
      if (!sameDomain || totalOverlap < 3 || strongOverlap < 2) return null;
      return { text: p.text.trim(), score: strongOverlap * 3 + totalOverlap };
    })
    .filter((item): item is { text: string; score: number } => Boolean(item && item.text.length > 0 && item.text.length <= 42))
    .sort((a, b) => b.score - a.score);
  if (scoredPool.length > 0 && (opts.forceConcreteGuess || isEasyOrMediumTier || rng() < 0.5)) {
    const topPool = scoredPool.slice(0, Math.min(3, scoredPool.length));
    return topPool[Math.floor(rng() * topPool.length)].text;
  }

  if (opts.pool && opts.pool.length > 0 && qNorm) {
    const inferredNumAfterPool = inferBlindNumericOrYearGuess(qLower, qNorm, isAllowed, rng);
    if (inferredNumAfterPool) {
      return inferredNumAfterPool;
    }
  }

  // 3. Question-type-guarded domain fallback; NEVER leak unrelated jargon ("Phương pháp định lượng", "Quang hợp") into mismatched questions!
  const qAsksPersonBroad =
    currentEntityType === "person" ||
    /\b(ai la|la ai|nguoi nao|tac gia|nha van|nha tho|nha khoa hoc|vi vua|danh tuong)\b/.test(qNorm);
  const qAsksPlaceBroad =
    currentEntityType === "place" ||
    /\b(o dau|noi nao|tinh nao|thanh pho nao|quoc gia nao|nuoc nao|chau luc nao)\b/.test(qNorm);
  const allowBroadDomainFallback =
    !isManagementOrEconQ &&
    opts.domain !== "hieu_biet_chung" &&
    !qAsksNumberOrYear &&
    !qAsksPersonBroad &&
    !qAsksPlaceBroad &&
    currentEntityType === "general";
  if (opts.mode === "tangToc") {
    if (opts.forceConcreteGuess && expectedKind !== "text") {
      const typedNums = numericFallbackForKind(expectedKind).filter(isAllowed);
      if (typedNums.length > 0) return typedNums[Math.floor(rng() * typedNums.length)];
    }
    if (opts.forceConcreteGuess && allowBroadDomainFallback) {
      const fallbackList = (FALLBACK_DOMAIN_DISTRACTORS[opts.domain] ?? []).filter(
        (c) => isAllowed(c) && isCandidateCompatibleWithKind(expectedKind, c)
      );
      if (fallbackList.length > 0) return fallbackList[Math.floor(rng() * fallbackList.length)];
    }
    // NEVER invent fake "Hình 1" / "Phương án A" unless the prompt genuinely offers explicit A/B/1/2 choice options!
    const hasExplicitChoiceLabels =
      /\b(?:phuong an|lua chon|hinh|buc tranh|mo hinh|the)\s*(?:[a-d]\b|[1-4]\b)/i.test(qNorm) &&
      /\b(?:chon|hinh nao|phuong an nao|la hinh)\b/i.test(qNorm);
    if (opts.forceConcreteGuess && qAsksNumberOrYear) {
      const typedNums = numericFallbackForKind(expectedKind).filter(isAllowed);
      if (typedNums.length > 0) return typedNums[Math.floor(rng() * typedNums.length)];
    }
    if (hasExplicitChoiceLabels) {
      const choiceFallback = /\bhinh\b/i.test(qNorm)
        ? ["Hình 1", "Hình 2", "Hình 3"].filter(isAllowed)
        : ["Phương án A", "Phương án B", "Phương án C"].filter(isAllowed);
      if (choiceFallback.length > 0) return choiceFallback[Math.floor(rng() * choiceFallback.length)];
    }
    return "";
  }

  if (opts.mode === "oral") {
    if (isManagementOrEconQ && expectedKind === "text" && /\b(phuong phap|nghien cuu|thu thap|du lieu|khao sat)\b/.test(qNorm)) {
      const mgmtPicked = pickNonMatching(RESEARCH_METHOD_DISTRACTORS);
      if (mgmtPicked) return mgmtPicked;
    }
    if (expectedKind !== "text") {
      if (opts.forceConcreteGuess) {
        const typedNums = numericFallbackForKind(expectedKind).filter(isAllowed);
        if (typedNums.length > 0) return typedNums[Math.floor(rng() * typedNums.length)];
      }
      return hesitantBlankOral();
    }
    if (opts.forceConcreteGuess) {
      if (qAsksPersonBroad) {
        const safePeople = GENERAL_PERSON_DISTRACTORS.filter(isAllowed);
        if (safePeople.length > 0) return safePeople[Math.floor(rng() * safePeople.length)];
      }
      if (qAsksPlaceBroad) {
        const safePlaces = ["Hà Nội", "Huế", "Đà Nẵng", "Việt Nam", "Pháp", "Nhật Bản"].filter(isAllowed);
        if (safePlaces.length > 0) return safePlaces[Math.floor(rng() * safePlaces.length)];
      }
      if (allowBroadDomainFallback) {
        const fallbackList = (FALLBACK_DOMAIN_DISTRACTORS[opts.domain] ?? []).filter(
          (c) => isAllowed(c) && isCandidateCompatibleWithKind("text", c)
        );
        if (fallbackList.length > 0) return fallbackList[Math.floor(rng() * fallbackList.length)];
      }
      if (!opts.suppressGenericJargon) {
        const safeConcrete = ["Nguyên lý cơ bản", "Hệ thống mở", "Phản ứng dây chuyền", "Hiệu ứng cộng hưởng"].filter(isAllowed);
        if (safeConcrete.length > 0) return safeConcrete[Math.floor(rng() * safeConcrete.length)];
      }
    }
    if (opts.veDichOwnerMode) {
      return hesitantBlankOral();
    }
    if (allowSkip && rng() < resolvedSkipChance) {
      return skipPhrase();
    }
    return hesitantBlankOral();
  }
  return "";
}

/**
 * Compatibility wrapper preserving existing call sites while enforcing blind prompt-only reasoning
 * (strictly excludes `correctAnswer` without ever inspecting or transforming its digits/words).
 */
export function generatePlausibleWrongAnswer(opts: {
  correctAnswer: string;
  domain: BotSubjectDomain;
  mode: "vcnv" | "tangToc" | "oral";
  questionText?: string;
  visibleSubject?: string | null;
  entityType?: QuestionEntityType;
  vcnvTargetLength?: number;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  allowSkip?: boolean;
  skipChance?: number;
  rulesetId?: RulesetId;
  veDichOwnerMode?: boolean;
  forceConcreteGuess?: boolean;
  difficultyTier?: QuestionDifficultyTier;
  aiShouldPass?: boolean;
  forbiddenAnswers?: string[];
  rng?: () => number;
}): string {
  const inferredVcnvLen =
    opts.mode === "vcnv"
      ? opts.vcnvTargetLength ?? cleanVcnvWord(opts.correctAnswer || "").length
      : undefined;
  return generateBlindContestantGuess({
    domain: opts.domain,
    mode: opts.mode,
    questionText: opts.questionText,
    visibleSubject: opts.visibleSubject,
    entityType: opts.entityType,
    vcnvTargetLength: inferredVcnvLen,
    pool: opts.pool,
    priorRoundEntities: opts.priorRoundEntities,
    allowSkip: opts.allowSkip,
    skipChance: opts.skipChance,
    rulesetId: opts.rulesetId,
    veDichOwnerMode: opts.veDichOwnerMode,
    forceConcreteGuess: opts.forceConcreteGuess,
    difficultyTier: opts.difficultyTier,
    aiShouldPass: opts.aiShouldPass,
    forbiddenAnswers: [...(opts.forbiddenAnswers ?? []), opts.correctAnswer].filter(Boolean),
    rng: opts.rng,
  });
}

export interface TypedAnswerPlan {
  shouldSubmit: boolean;
  initialText: string;
  initialDelayMs: number;
  physicalTypingMs: number;
  revisedText?: string;
  revisedDelayMs?: number;
  revisionReason?: "misclick" | "hesitation";
  secondRevisedText?: string;
  secondRevisedDelayMs?: number;
  willBeCorrect: boolean;
}

function createMisclickDraft(intended: string, rng: () => number): string {
  const clean = intended.trim();
  if (!clean) return "";
  if (clean.length >= 4 && rng() < 0.55) {
    // Accidental premature Enter while still typing the word/number
    const cutLen = Math.max(2, Math.min(clean.length - 1, Math.floor(clean.length * (0.42 + rng() * 0.3))));
    const sliced = clean.slice(0, cutLen).trim();
    if (sliced && sliced !== clean) return sliced;
  }
  const chars = Array.from(clean);
  if (chars.length >= 3) {
    // Adjacent key transposition or duplicated character slip
    const idx = Math.max(0, Math.min(chars.length - 2, Math.floor(rng() * (chars.length - 1))));
    if (chars[idx] !== chars[idx + 1] && chars[idx] !== " " && chars[idx + 1] !== " ") {
      const swapped = [...chars];
      const tmp = swapped[idx];
      swapped[idx] = swapped[idx + 1];
      swapped[idx + 1] = tmp;
      const res = swapped.join("");
      if (res !== clean) return res;
    }
    const doubled = `${clean}${chars[chars.length - 1]}`;
    if (doubled !== clean) return doubled;
  }
  return clean.length > 1 ? clean.slice(0, -1) : `${clean}${clean}`;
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
  acceptedAnswers?: string[];
  domain: BotSubjectDomain;
  timerMs: number;
  questionText?: string;
  visibleSubject?: string | null;
  entityType?: QuestionEntityType;
  vcnvTargetLength?: number;
  difficultyDelta?: number;
  difficulty?: QuestionDifficultyEstimate;
  /** Minimum delay before submitting when visual/video clues arrive progressively */
  minClueDelayMs?: number;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  aiDistractors?: string[];
  aiCandidateAnswer?: string | null;
  aiConfidence?: number;
  aiShouldPass?: boolean;
  forbiddenAnswers?: string[];
  rng?: () => number;
}): TypedAnswerPlan {
  const rng = opts.rng ?? Math.random;
  const resolvedEntityType: QuestionEntityType =
    opts.entityType ?? classifyQuestionEntityType(opts.questionText, opts.visibleSubject);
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
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: opts.mode === "tangToc" ? "tangToc" : "vcnv",
    traits,
    mood: opts.mentalEval.mental.mood,
  });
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
  let revisionReason: "misclick" | "hesitation" | undefined;
  let secondRevisedText: string | undefined;
  const mood = opts.mentalEval.mental.mood;
  const misclickChance = clamp(
    0.032 +
      (mood === "nervous" ? 0.035 : 0) +
      (speedNorm > 0.7 ? 0.02 : 0) -
      (opts.profile.composure / 100) * 0.015,
    0.02,
    0.095
  );

  const isOrderingOrNumericPrompt =
    opts.mode === "tangToc" &&
    (extractVisibleOrderingTokens(opts.questionText ?? "").length >= 3 ||
      /\b(sap xep|thu tu|trinh tu|lan luot|dien so|con thieu|bao nhieu|gia tri|ket qua|so nao|nam nao|the ky)\b/.test(
        qNorm
      ));

  if (!knowsAnswer) {
    const isTangTocMode = opts.mode === "tangToc";
    const forbiddenNorm = new Set(
      (opts.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
    );
    const mismatchedPriorNorm = new Set(
      (opts.priorRoundEntities ?? [])
        .filter((e) => e && e.entityType !== resolvedEntityType)
        .map((e) => normalizeAnswer(e.text))
        .filter(Boolean)
    );
    const cleanAiCand = String(opts.aiCandidateAnswer ?? "").trim();
    const aiCandNorm = normalizeAnswer(cleanAiCand);
    const canUseAiCand =
      Boolean(cleanAiCand) &&
      !isNonAnswerExcuseText(cleanAiCand) &&
      !forbiddenNorm.has(aiCandNorm) &&
      !mismatchedPriorNorm.has(aiCandNorm) &&
      isCandidateCompatibleWithEntity(resolvedEntityType, cleanAiCand);

    if (opts.aiShouldPass === true && !canUseAiCand) {
      planShouldSubmit = false;
      initialText = "";
    } else if (canUseAiCand) {
      const formattedAi = opts.mode === "vcnv" ? cleanAiCand.toUpperCase() : cleanAiCand;
      planWillBeCorrect = isBlindAnswerCorrect(formattedAi, opts.correctAnswer, opts.acceptedAnswers);
      initialText = formattedAi;
    } else {
      const baseBlank = isOrderingOrNumericPrompt
        ? 0.03
        : isTangTocMode
        ? 0.04 + (1 - opts.profile.boldness / 100) * 0.07
        : isHardDiff && style !== "cau_kho"
        ? 0.36
        : 0.20 + (1 - opts.profile.boldness / 100) * 0.18;
      const blankChance = isOrderingOrNumericPrompt
        ? 0.03
        : isTangTocMode
        ? diff?.tier === "trivial"
          ? 0
          : diff?.tier === "easy"
          ? 0.02
          : clamp(baseBlank + (diff?.blankChanceDelta ?? 0) * 0.25, 0.03, 0.14)
        : diff?.tier === "trivial"
        ? 0
        : diff?.tier === "easy"
        ? clamp(baseBlank + (diff?.blankChanceDelta ?? -0.28), 0, 0.02)
        : clamp(baseBlank + (diff?.blankChanceDelta ?? 0), 0.04, 0.78);
      if (rng() < blankChance) {
        planShouldSubmit = false;
        initialText = "";
      } else {
        const wrongText = generateBlindContestantGuess({
          domain: opts.domain,
          mode: opts.mode,
          questionText: opts.questionText,
          visibleSubject: opts.visibleSubject,
          entityType: resolvedEntityType,
          vcnvTargetLength: opts.mode === "vcnv" ? opts.vcnvTargetLength ?? cleanVcnvWord(opts.correctAnswer || "").length : undefined,
          pool: opts.pool,
          priorRoundEntities: opts.priorRoundEntities,
          difficultyTier: diff?.tier,
          aiDistractors: opts.aiDistractors,
          aiShouldPass: opts.aiShouldPass,
          forceConcreteGuess: isTangTocMode || isOrderingOrNumericPrompt,
          forbiddenAnswers: opts.forbiddenAnswers,
          rng,
        });
        if (!wrongText.trim() || isNonAnswerExcuseText(wrongText)) {
          planShouldSubmit = false;
          initialText = "";
        } else {
          planWillBeCorrect = isBlindAnswerCorrect(wrongText, opts.correctAnswer, opts.acceptedAnswers);
          initialText = wrongText;
        }
      }
    }
  } else {
    initialText = finalCorrect;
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
  const rawDelay =
    baseDelayMs *
    opts.mentalEval.delayMultiplier *
    diffSpeed *
    (revisionReason === "misclick"
      ? 0.72
      : revisionReason === "hesitation" && isOrderingOrNumericPrompt
      ? 0.62
      : 1.0);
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

  // Strictly guarantee at least 2.0s remain on timer when submitting revisions
  const maxRevisionClockMs = Math.max(1200, Math.min(maxUsableMs, opts.timerMs - 2000));
  if (revisedText) {
    const reviseTyping = estimateTypingDurationMs({
      text: revisedText,
      speed: opts.profile.speed,
      composure: opts.profile.composure,
      mode: opts.mode,
      rng,
    });
    const retypeGap =
      revisionReason === "misclick"
        ? Math.round(850 + rng() * 700)
        : isOrderingOrNumericPrompt
        ? Math.round(3200 + rng() * 4200)
        : Math.round(1350 + rng() * 1450);
    const retypeBuffer = retypeGap + Math.round(reviseTyping.typingMs * 0.75);
    const firstRevAt = initialDelayMs + retypeBuffer;
    if (firstRevAt < maxRevisionClockMs) {
      let secondRevAt: number | undefined;
      let validSecondText: string | undefined;
      if (secondRevisedText) {
        const secondTyping = estimateTypingDurationMs({
          text: secondRevisedText,
          speed: opts.profile.speed,
          composure: opts.profile.composure,
          mode: opts.mode,
          rng,
        });
        const candidateSecondAt = firstRevAt + Math.round(1150 + rng() * 1200) + Math.round(secondTyping.typingMs * 0.7);
        if (candidateSecondAt < maxRevisionClockMs) {
          validSecondText = secondRevisedText;
          secondRevAt = candidateSecondAt;
        }
      }
      return {
        shouldSubmit: true,
        initialText,
        initialDelayMs,
        physicalTypingMs: typingProfile.typingMs,
        revisedText,
        revisedDelayMs: firstRevAt,
        revisionReason,
        ...(validSecondText && secondRevAt != null
          ? {
              secondRevisedText: validSecondText,
              secondRevisedDelayMs: secondRevAt,
            }
          : {}),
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

export interface BlindTypedAnswerResult {
  shouldSubmit: boolean;
  initialText: string;
  initialDelayMs: number;
  physicalTypingMs: number;
  confidence: number;
  shouldPass: boolean;
  entityType: QuestionEntityType;
}

export interface BlindAiReasoningInput {
  entityType?: QuestionEntityType;
  candidateAnswer?: string | null;
  wrongGuesses?: string[];
  confidence?: number;
  shouldPass?: boolean;
}

function buildProfileFromPersona(persona: BotPersonaProfile, seatId: number): OlympiaBotProfile {
  const preset = BOT_TIER_PRESETS[persona.tier] ?? BOT_TIER_PRESETS.tuan;
  const speedFromPersona =
    "speed" in persona && typeof (persona as { speed?: unknown }).speed === "number"
      ? (persona as { speed: number }).speed
      : preset.speed;
  return {
    seatId,
    enabled: true,
    tier: persona.tier,
    playstyle: persona.playstyle,
    secondaryPlaystyle: persona.secondaryPlaystyle,
    adaptiveMode: true,
    knowledge: persona.knowledge,
    speed: speedFromPersona,
    boldness: persona.boldness,
    composure: persona.composure,
  };
}

/**
 * Strictly Answer-Blind typed contestant planner (VCNV / Tăng Tốc).
 * Never accepts `correctAnswer`, `acceptedAnswers`, `keyword`, or `explanation`.
 */
export function planBlindTypedContestantAnswer(opts: {
  ctx: BlindQuestionContext;
  mentalEval?: MentalEvaluation;
  timerMs: number;
  domain?: BotSubjectDomain;
  difficulty?: QuestionDifficultyEstimate;
  minClueDelayMs?: number;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  aiResult?: BlindAiReasoningInput | null;
  rng?: () => number;
}): BlindTypedAnswerResult {
  const rng = opts.rng ?? Math.random;
  const { ctx } = opts;
  const mode: "vcnv" | "tangToc" = ctx.round === "vcnv" ? "vcnv" : "tangToc";
  const profile = buildProfileFromPersona(ctx.persona, ctx.seatId);
  const mentalEval =
    opts.mentalEval ??
    evaluateBotMentalState(
      profile,
      { ...createInitialMentalState(), mood: ctx.mood ?? "calm" },
      { round: ctx.round, seatScore: 100, leaderScore: 100 }
    );
  const domain = opts.domain ?? classifyQuestionDomain(ctx.visibleSubject, ctx.questionText);
  const entityType: QuestionEntityType =
    ctx.entityType ??
    opts.aiResult?.entityType ??
    classifyQuestionEntityType(ctx.questionText, ctx.visibleSubject);
  const diff = opts.difficulty ?? estimateBlindQuestionDifficulty(ctx);
  const maxUsableMs = Math.max(2500, opts.timerMs - 1100);

  const forbiddenNorm = new Set(
    (ctx.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (ctx.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== entityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );

  const aiCandRaw = String(opts.aiResult?.candidateAnswer ?? "").trim();
  const aiCandNorm = normalizeAnswer(aiCandRaw);
  const aiCandValid =
    Boolean(aiCandRaw) &&
    !isNonAnswerExcuseText(aiCandRaw) &&
    !forbiddenNorm.has(aiCandNorm) &&
    !mismatchedPriorNorm.has(aiCandNorm) &&
    isCandidateCompatibleWithEntity(entityType, aiCandRaw);

  let chosen = "";
  let shouldPass = false;
  let confidence = clamp(
    typeof opts.aiResult?.confidence === "number"
      ? opts.aiResult.confidence
      : aiCandValid
      ? 0.72
      : 0.3,
    0,
    1
  );

  if (opts.aiResult?.shouldPass === true && !aiCandValid) {
    shouldPass = true;
    chosen = "";
  } else if (aiCandValid) {
    chosen = mode === "vcnv" ? aiCandRaw.toUpperCase() : aiCandRaw;
    shouldPass = false;
  } else {
    const qNorm = stripAccentsLower(ctx.questionText ?? "");
    const isOrderingOrNumericPrompt =
      mode === "tangToc" &&
      (extractVisibleOrderingTokens(ctx.questionText ?? "").length >= 3 ||
        /\b(sap xep|thu tu|trinh tu|lan luot|dien so|con thieu|bao nhieu|gia tri|ket qua|so nao|nam nao|the ky)\b/.test(
          qNorm
        ));
    const guess = generateBlindContestantGuess({
      domain,
      mode,
      questionText: ctx.questionText,
      visibleSubject: ctx.visibleSubject,
      entityType,
      vcnvTargetLength: mode === "vcnv" ? ctx.vcnvTargetLength ?? undefined : undefined,
      pool: opts.pool,
      priorRoundEntities: ctx.priorRoundEntities,
      difficultyTier: diff.tier,
      aiDistractors: opts.aiResult?.wrongGuesses,
      aiShouldPass: opts.aiResult?.shouldPass,
      forceConcreteGuess: isOrderingOrNumericPrompt,
      forbiddenAnswers: ctx.forbiddenAnswers,
      rng,
    });
    if (!guess.trim() || isNonAnswerExcuseText(guess)) {
      shouldPass = true;
      chosen = "";
      confidence = Math.min(confidence, 0.25);
    } else {
      chosen = guess;
      shouldPass = false;
    }
  }

  const typingProfile = estimateTypingDurationMs({
    text: chosen || "1234",
    speed: profile.speed,
    composure: profile.composure,
    mode,
    rng,
  });
  const speedNorm = clamp(profile.speed / 100, 0, 1);
  const floorMs = Math.max(
    typingProfile.isShortDirect ? typingProfile.typingMs : Math.min(maxUsableMs, Math.max(1150, typingProfile.typingMs)),
    Math.min(opts.minClueDelayMs ?? 0, maxUsableMs)
  );
  const rawDelay =
    (floorMs + opts.timerMs * (0.12 + rng() * 0.28 - speedNorm * 0.05)) *
    mentalEval.delayMultiplier *
    diff.speedMultiplier;
  const initialDelayMs = Math.round(clamp(rawDelay, floorMs, maxUsableMs));

  if (shouldPass || !chosen) {
    return {
      shouldSubmit: false,
      initialText: "",
      initialDelayMs,
      physicalTypingMs: typingProfile.typingMs,
      confidence,
      shouldPass: true,
      entityType,
    };
  }

  return {
    shouldSubmit: true,
    initialText: chosen,
    initialDelayMs,
    physicalTypingMs: typingProfile.typingMs,
    confidence,
    shouldPass: false,
    entityType,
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
  rulesetId?: RulesetId;
  questionLength?: number;
  remainingClockMs?: number;
  rng?: () => number;
}): RapidKhoiDongTiming {
  const rng = opts.rng ?? Math.random;
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: "khoiDong",
    mood: opts.mentalEval.mental.mood,
  });
  const isFastStyle = style === "toc_do" || style === "but_pha";
  const isDeepStyle = style === "cau_kho";
  const isShortQ = (opts.questionLength ?? 60) < 65;
  const lowClock = opts.remainingClockMs != null && opts.remainingClockMs > 0 && opts.remainingClockMs < 15000;
  const baseSkipFactor = getRulesetSkipProbabilityFactor(opts.rulesetId);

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
    // Tier 3: Hesitant / thinking hard (1100-1750ms) or ruleset-scaled quick skip
    const skipChance = !opts.isCorrect
      ? lowClock
        ? Math.min(0.68, baseSkipFactor * 1.38)
        : baseSkipFactor
      : 0;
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
    quickSkip: !opts.isCorrect && lowClock && rng() < Math.min(0.4, baseSkipFactor * 0.7),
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
  rulesetId?: RulesetId;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  heardWrongAnswers?: string[];
  visibleSubject?: string | null;
  entityType?: QuestionEntityType;
  aiDistractors?: string[];
  aiCandidateAnswer?: string | null;
  aiConfidence?: number;
  aiShouldPass?: boolean;
  rng?: () => number;
}): BuzzDecision {
  const rng = opts.rng ?? Math.random;
  const resolvedEntityType: QuestionEntityType =
    opts.entityType ?? classifyQuestionEntityType(opts.questionText, opts.visibleSubject);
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
    heardWrongAnswers: opts.heardWrongAnswers,
    isStealAttempt: Boolean(opts.isSteal),
  });

  // Roll #1: recall / clue check (preserves deterministic PRNG slot #1 before Roll #2 blocking)
  const initialRecall = rng() < prob;
  const composureNorm = clamp(opts.profile.composure / 100, 0, 1);
  // Live execution slip under 5s steal pressure or distraction: "having a hunch/clue" can still slip into a wrong answer!
  const slipChance =
    opts.isSteal && diff?.tier !== "trivial"
      ? clamp((1 - composureNorm) * 0.14 + (opts.heardWrongAnswers?.length ? 0.05 : 0), 0.04, 0.19)
      : 0;
  const knows = initialRecall && !(slipChance > 0 && rng() < slipChance);
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: opts.isSteal ? "veDich" : "khoiDong",
    traits,
    mood: opts.mentalEval.mental.mood,
    isTrailing: opts.isOpponentDominating,
  });

  const qPts = opts.questionPoints ?? (opts.isSteal ? 20 : 10);
  const myScore = opts.seatScore ?? 0;
  const diffPenalty = opts.difficulty ? opts.difficulty.accuracyDelta : (opts.difficultyDelta ?? 0);
  const resolvedRuleset = opts.rulesetId ?? opts.lookahead?.rulesetId;
  const isO22SharedFast = !opts.isSteal && resolvedRuleset === "O22";
  // "Knows" means having at least a small logical clue/hunch rather than 100% certainty; bold/trailing contestants try lower-floor hunches
  const cluelessFloor = opts.isSteal
    ? boldnessNorm >= 0.58 || opts.isOpponentDominating
      ? 0.09
      : 0.15
    : isO22SharedFast
    ? 0.14
    : 0.18;
  const completelyClueless = !knows && prob < cluelessFloor;

  let blockingChance = 0;
  let nobodyExpectedToKnow = false;
  const look = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;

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

    if ((opts.difficulty?.tier === "extreme" && maxOpponentKnowProb < 0.42) || maxOpponentKnowProb < 0.28) {
      nobodyExpectedToKnow = true;
    }

    const isFinalSharedSlice =
      !opts.isSteal &&
      opts.lookahead?.remainingSharedQuestions !== undefined &&
      opts.lookahead.remainingSharedQuestions <= 2;

    const desperateLateSteal =
      Boolean(opts.isSteal) &&
      Boolean(look && !look.selfStillHasVeDichTurn && myScore < top1Score && myScore >= qPts / 2);
    const unfavorableScoreTrap =
      (!opts.isSteal && myScore <= 15 && !isO22SharedFast) ||
      (Boolean(opts.isSteal) && !desperateLateSteal && myScore <= qPts && top1Score - myScore > qPts * 3);

    if (!nobodyExpectedToKnow && !completelyClueless && !unfavorableScoreTrap && !traits.isCalculation) {
      const styleAggro = style === "but_pha" ? 0.04 : style === "toc_do" ? 0.02 : 0;
      const closeDramaBonus = isTightTopRace ? 0.03 : 0;
      const o22Boost = isO22SharedFast ? 1.65 : 1.0;

      if (look?.canCoastSafely) {
        // Safely clear of all future threats -> NEVER risk `-pts/2` on an unsure blind buzz!
        blockingChance = 0;
      } else {
        let urgencyFactor = 1.0 * o22Boost;
        if (opts.isSteal && look) {
          if (!look.selfStillHasVeDichTurn) {
            // Own Về Đích turn is over: stealing is the LAST path forward
            urgencyFactor = 1.15 + look.strategicDepth * 0.25;
          } else if (qPts >= 30 && look.strategicDepth >= 0.6) {
            // Still have full own turn ahead: avoid recklessly burning -15đ on blind 30pt steals
            urgencyFactor = style === "but_pha" ? 0.62 : 0.4;
          }
        } else if (isFinalSharedSlice && look && myScore < top1Score && myScore >= top2Score - 15) {
          urgencyFactor = 1.2 * o22Boost;
        }
        if (threatensTop1) {
          blockingChance = clamp(
            (0.075 + boldnessNorm * 0.065 + styleAggro + closeDramaBonus + Math.max(0, bestThreatKnowProb - 0.42) * 0.1) *
              urgencyFactor,
            0.055,
            isO22SharedFast ? 0.28 : 0.18
          );
        } else if (threatensTop2) {
          blockingChance = clamp(
            (0.025 + boldnessNorm * 0.04 + styleAggro * 0.4 + closeDramaBonus * 0.5) * urgencyFactor,
            0.015,
            isO22SharedFast ? 0.16 : 0.09
          );
        } else if (isO22SharedFast && prob >= 0.24 && (opts.profile.boldness >= 58 || style === "but_pha" || style === "toc_do")) {
          // O22 fast 2s-lock format encourages sharper speculative buzzes when in a non-leading sprint
          blockingChance = clamp(0.08 + boldnessNorm * 0.08, 0.06, 0.18);
        }
        if (opts.isSteal && (threatensTop1 || threatensTop2 || isTightTopRace || desperateLateSteal || opts.isOpponentDominating) && (boldnessNorm >= 0.56 || isTightTopRace || desperateLateSteal)) {
          const stealSpeculative = clamp(
            (0.06 + boldnessNorm * 0.14 + (isTightTopRace ? 0.05 : 0) + (desperateLateSteal ? 0.06 : 0)) *
              Math.min(1.35, urgencyFactor),
            0.05,
            0.32
          );
          blockingChance = Math.max(blockingChance, stealSpeculative);
        }
      }
    }
  } else if (!completelyClueless && !traits.isCalculation && (myScore > 15 || isO22SharedFast)) {
    const blockingBonus = opts.isOpponentDominating ? 0.06 + boldnessNorm * 0.06 : 0;
    const baseGamble = isO22SharedFast
      ? 0.09 + boldnessNorm * 0.1
      : opts.isSteal
      ? 0.07 + boldnessNorm * 0.13
      : 0.03 + boldnessNorm * 0.05;
    blockingChance = clamp(baseGamble + blockingBonus, 0.02, isO22SharedFast ? 0.22 : opts.isSteal ? 0.26 : 0.12);
  }

  const shouldBuzz = knows || (!nobodyExpectedToKnow && !completelyClueless && blockingChance > 0 && rng() < blockingChance);

  // Natural 3-tier buzzer reflex distribution calibrated by question difficulty
  // Speculative steal buzzers with high boldness/speed can still snap early and win the race (allowing realistic wrong steals)
  const rawFastTier = clamp(
    (knows ? 0.32 : opts.isSteal ? 0.18 + boldnessNorm * 0.1 : 0.1) +
      speedNorm * 0.18 +
      (style === "toc_do" ? 0.14 : style === "but_pha" ? 0.08 : 0) +
      (opts.mentalEval.mental.mood === "hyped" ? 0.1 : 0) +
      (diff?.tier === "trivial" ? 0.12 : diff?.tier === "easy" ? 0.06 : 0),
    0.08,
    0.72
  );
  const fastTierChance =
    diff?.tier === "extreme"
      ? opts.isSteal
        ? 0.06
        : 0
      : diff?.tier === "hard"
      ? Math.min(rawFastTier, opts.isSteal ? 0.12 : 0.04)
      : rawFastTier;
  const baseLateTier = clamp(
    (knows ? 0.14 : opts.isSteal ? 0.26 : 0.38) +
      (opts.mentalEval.mental.mood === "nervous" ? 0.12 : 0) -
      speedNorm * 0.1 -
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

  if (!knows && opts.aiShouldPass === true && !opts.aiCandidateAnswer) {
    return {
      shouldBuzz: false,
      delayMs: 0,
      willBeCorrect: false,
      spokenAnswer: "",
    };
  }

  const heardNorm = new Set(
    (opts.heardWrongAnswers ?? []).map((h) => normalizeAnswer(h)).filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (opts.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== resolvedEntityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );
  const aiCandClean = String(opts.aiCandidateAnswer ?? "").trim();
  const aiCandNorm = normalizeAnswer(aiCandClean);
  const canUseAiCand =
    Boolean(aiCandClean) &&
    !isNonAnswerExcuseText(aiCandClean) &&
    !heardNorm.has(aiCandNorm) &&
    !mismatchedPriorNorm.has(aiCandNorm) &&
    isCandidateCompatibleWithEntity(resolvedEntityType, aiCandClean);

  const spokenAnswer = knows
    ? opts.correctAnswer
    : canUseAiCand
    ? aiCandClean
    : generateBlindContestantGuess({
        domain: opts.domain,
        mode: "oral",
        questionText: opts.questionText,
        visibleSubject: opts.visibleSubject,
        entityType: resolvedEntityType,
        pool: opts.pool,
        priorRoundEntities: opts.priorRoundEntities,
        allowSkip: false,
        forceConcreteGuess: Boolean((opts.isSteal || opts.maxWindowMs >= 4500) && !opts.aiShouldPass),
        suppressGenericJargon: true,
        aiDistractors: opts.aiDistractors,
        aiShouldPass: opts.aiShouldPass,
        forbiddenAnswers: opts.heardWrongAnswers,
        rng,
      });
  const effectiveCorrect =
    knows || isBlindAnswerCorrect(spokenAnswer, opts.correctAnswer);

  // Never allow buzzing just to utter a non-answer / give-up excuse ("em chưa rõ", "quên", etc.) or an entity-mismatched guess
  const isNonAnswerExcuse = isNonAnswerExcuseText(spokenAnswer);
  const isEntityCompatible =
    knows || isCandidateCompatibleWithEntity(resolvedEntityType, spokenAnswer);
  const hasConcreteAnswer = !isNonAnswerExcuse && isEntityCompatible;
  return {
    shouldBuzz: shouldBuzz && hasConcreteAnswer,
    delayMs,
    willBeCorrect: effectiveCorrect,
    spokenAnswer: hasConcreteAnswer ? spokenAnswer : "",
  };
}

export interface BlindBuzzDecision {
  shouldBuzz: boolean;
  delayMs: number;
  spokenAnswer: string;
  confidence: number;
  isSkimmingRush: boolean;
  readingMs: number;
}

/**
 * 100% Blind Multi-Layer Buzzer Decision (ZERO `correctAnswer` input):
 * - Contestant sees 100% of the question on their podium monitor and reads at their natural `readingWps`.
 * - Never enforces a binary "must know 100% to buzz" prejudice: uses the bot's own subjective LLM conviction
 *   (`aiCandidateAnswer` + `aiConfidence`) OR bold/deductive hypotheses (`aiDistractors` / blind guess)
 *   combined with live emotion (`hyped`/`clutch`/`nervous`), `boldness`, and scoreboard stakes.
 * - Does NOT return `willBeCorrect` — grading happens strictly AFTER speaking in the isolated Auto-Judge layer.
 */
export function planBlindBotBuzzDecision(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  questionText: string;
  domain: BotSubjectDomain;
  maxWindowMs: number;
  isSteal?: boolean;
  isCauHoiPhu?: boolean;
  questionPoints?: number;
  seatScore?: number;
  opponents?: OpponentThreatSnapshot[];
  isOpponentDominating?: boolean;
  lookahead?: MatchLookaheadContext;
  rulesetId?: RulesetId;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  heardWrongAnswers?: string[];
  visibleSubject?: string | null;
  entityType?: QuestionEntityType;
  aiCandidateAnswer?: string | null;
  aiDistractors?: string[];
  aiConfidence?: number;
  aiShouldPass?: boolean;
  rng?: () => number;
}): BlindBuzzDecision {
  const rng = opts.rng ?? Math.random;
  const resolvedEntityType: QuestionEntityType =
    opts.entityType ?? classifyQuestionEntityType(opts.questionText, opts.visibleSubject);
  const resolvedRuleset = opts.rulesetId ?? opts.lookahead?.rulesetId;
  const isO22 = !opts.isSteal && !opts.isCauHoiPhu && resolvedRuleset === "O22";
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const composureNorm = clamp(opts.profile.composure / 100, 0, 1);
  const mood = opts.mentalEval.mental.mood;
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: opts.isSteal ? "veDich" : opts.isCauHoiPhu ? "cauHoiPhu" : "khoiDong",
    mood,
    isTrailing: opts.isOpponentDominating,
  });

  const reading = computeBotReadingDelayMs({
    questionText: opts.questionText,
    speed: opts.profile.speed,
    boldness: opts.profile.boldness,
    composure: opts.profile.composure,
    playstyle: style,
    mood,
    isRapidTimed: !opts.isSteal,
    isO22,
    maxWindowMs: opts.maxWindowMs,
    rng,
  });

  const heardNorm = new Set(
    (opts.heardWrongAnswers ?? []).map((h) => normalizeAnswer(h)).filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (opts.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== resolvedEntityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );

  const aiCandClean = String(opts.aiCandidateAnswer ?? "").trim();
  const aiCandNorm = normalizeAnswer(aiCandClean);
  const hasValidAiCand =
    Boolean(aiCandClean) &&
    !isNonAnswerExcuseText(aiCandClean) &&
    !heardNorm.has(aiCandNorm) &&
    !mismatchedPriorNorm.has(aiCandNorm) &&
    isCandidateCompatibleWithEntity(resolvedEntityType, aiCandClean);

  const rawConf =
    typeof opts.aiConfidence === "number" && Number.isFinite(opts.aiConfidence)
      ? clamp(opts.aiConfidence, 0, 1)
      : hasValidAiCand
      ? 0.62
      : 0.22;

  const look = opts.lookahead ? evaluateMatchLookahead(opts.profile, opts.lookahead) : null;
  const canCoastSafely = Boolean(look?.canCoastSafely);
  const qPts = opts.questionPoints ?? (opts.isSteal ? 20 : 10);
  const halfPenalty = Math.ceil(qPts / 2);
  const myScore = opts.seatScore ?? 0;

  // Game-theory tactical blocking: in late questions / steals, if an eligible opponent winning +qPts
  // would overtake 1st place (or overtake us), while losing -qPts/2 still keeps us competitive/ahead,
  // a smart contestant can deliberately buzz to BLOCK the opponent even without knowing the answer!
  let threatensLeadForBlock = false;
  if (opts.opponents && opts.opponents.length > 0) {
    const allScores = [myScore, ...opts.opponents.map((o) => o.score)].sort((a, b) => b - a);
    const top1Score = allScores[0] ?? myScore;
    for (const opp of opts.opponents) {
      if (!opp.eligibleToAnswer) continue;
      const oppIfWins = opp.score + qPts;
      const selfIfWrong = Math.max(0, myScore - halfPenalty);
      const blocksOvertake =
        oppIfWins >= top1Score &&
        oppIfWins > myScore &&
        selfIfWrong >= opp.score; // Taking -pts/2 still holds off opp's current score!
      if (blocksOvertake) {
        threatensLeadForBlock = true;
        break;
      }
    }
  }
  const isLateCrunch = Boolean(
    (opts.isSteal && look && (!look.selfStillHasVeDichTurn || (opts.lookahead?.remainingTurnsAfterMe ?? 2) <= 1)) ||
      (!opts.isSteal &&
        opts.lookahead?.remainingSharedQuestions !== undefined &&
        opts.lookahead.remainingSharedQuestions <= 2)
  );
  const tacticalBlockOpportunity =
    threatensLeadForBlock && (isLateCrunch || Boolean(opts.isSteal)) && myScore >= halfPenalty;
  const isDesperateTrailing = Boolean(
    opts.isOpponentDominating || (look && !look.selfStillHasVeDichTurn && opts.isSteal)
  );
  const luckSprintOpportunity = Boolean(
    !canCoastSafely &&
      (isDesperateTrailing || isLateCrunch) &&
      (boldnessNorm >= 0.55 || style === "but_pha" || mood === "hyped" || mood === "clutch")
  );

  // Personal subjective buzz threshold (NOT a binary "must know" gate!)
  let buzzThreshold = opts.isSteal ? 0.56 : opts.isCauHoiPhu ? 0.42 : isO22 ? 0.44 : 0.48;
  buzzThreshold -= boldnessNorm * 0.16;
  if (style === "but_pha" || style === "toc_do") buzzThreshold -= 0.05;
  if (mood === "hyped") buzzThreshold -= 0.08;
  else if (mood === "clutch") buzzThreshold -= 0.04;
  else if (mood === "nervous") buzzThreshold += 0.12;
  if (isDesperateTrailing) buzzThreshold -= 0.08;
  if (canCoastSafely) buzzThreshold += 0.18;
  buzzThreshold = clamp(buzzThreshold, 0.22, 0.82);

  let chosenAnswer = "";
  let shouldBuzz = false;
  let effectiveConfidence = rawConf;

  if (hasValidAiCand && !opts.aiShouldPass) {
    // Bot's own blind brain deduced a candidate answer; buzz if subjective conviction crosses personal threshold
    const jitter = (rng() - 0.5) * 0.14;
    if (rawConf + jitter >= buzzThreshold) {
      chosenAnswer = aiCandClean;
      shouldBuzz = true;
      effectiveConfidence = rawConf;
    }
  } else {
    // Bot didn't recall directly (`shouldPass` or no cached LLM candidate yet):
    // Bold / hyped / trailing contestants can still attempt a multi-layer deductive hypothesis!
    const validDistractor = (opts.aiDistractors ?? []).find((d) => {
      const clean = String(d ?? "").trim();
      const n = normalizeAnswer(clean);
      return (
        Boolean(clean) &&
        !isNonAnswerExcuseText(clean) &&
        !heardNorm.has(n) &&
        !mismatchedPriorNorm.has(n) &&
        isCandidateCompatibleWithEntity(resolvedEntityType, clean)
      );
    });
    const speculativeDrive =
      boldnessNorm * 0.34 +
      (mood === "hyped" ? 0.14 : mood === "clutch" ? 0.08 : mood === "nervous" ? -0.14 : 0) +
      (style === "but_pha" ? 0.12 : style === "toc_do" ? 0.08 : 0) +
      (isO22 ? 0.1 : 0) +
      (isDesperateTrailing ? 0.14 : 0) +
      (tacticalBlockOpportunity ? 0.38 : 0) +
      (luckSprintOpportunity ? 0.16 : 0) -
      (canCoastSafely && !tacticalBlockOpportunity ? 0.35 : 0) -
      (composureNorm > 0.75 && !tacticalBlockOpportunity ? 0.08 : 0);

    const buzzTriggerProb = tacticalBlockOpportunity
      ? clamp(0.45 + boldnessNorm * 0.3 + (isLateCrunch ? 0.12 : 0), 0.35, 0.85)
      : clamp(speculativeDrive * 0.65, 0.04, 0.48);

    if ((tacticalBlockOpportunity || speculativeDrive > 0.26) && rng() < buzzTriggerProb) {
      const blindHypothesis =
        validDistractor ||
        generateBlindContestantGuess({
          domain: opts.domain,
          mode: "oral",
          questionText: opts.questionText,
          visibleSubject: opts.visibleSubject,
          entityType: resolvedEntityType,
          pool: opts.pool,
          priorRoundEntities: opts.priorRoundEntities,
          allowSkip: false,
          forceConcreteGuess: true,
          suppressGenericJargon: true,
          aiDistractors: opts.aiDistractors,
          forbiddenAnswers: opts.heardWrongAnswers,
          rng,
        });
      if (
        blindHypothesis &&
        !isNonAnswerExcuseText(blindHypothesis) &&
        isCandidateCompatibleWithEntity(resolvedEntityType, blindHypothesis)
      ) {
        chosenAnswer = blindHypothesis;
        shouldBuzz = true;
        effectiveConfidence = clamp(0.32 + boldnessNorm * 0.22, 0.25, 0.58);
      }
    }
  }

  const delayMs = opts.isSteal || opts.isCauHoiPhu
    ? clamp(
        Math.round(
          effectiveConfidence >= 0.65
            ? 55 + Math.round(rng() * 145)
            : effectiveConfidence >= 0.48
            ? 125 + Math.round(rng() * 215)
            : 230 + Math.round(rng() * 390)
        ),
        50,
        Math.max(500, opts.maxWindowMs)
      )
    : clamp(
        Math.round(
          reading.readingMs +
            (effectiveConfidence < 0.5 ? 180 + Math.round(rng() * 260) : Math.round(rng() * 140))
        ),
        320,
        Math.max(500, opts.maxWindowMs)
      );

  return {
    shouldBuzz: shouldBuzz && Boolean(chosenAnswer),
    delayMs,
    spokenAnswer: shouldBuzz ? chosenAnswer : "",
    confidence: effectiveConfidence,
    isSkimmingRush: reading.isSkimmingRush,
    readingMs: reading.readingMs,
  };
}

export interface BlindBuzzDecisionResult {
  shouldBuzz: boolean;
  delayMs: number;
  spokenAnswer: string;
  confidence: number;
  shouldPass: boolean;
  entityType: QuestionEntityType;
}

/**
 * Strictly Answer-Blind buzzer decision planner (Khởi Động shared, Về Đích steal, CHP).
 * Never accepts `correctAnswer`, `acceptedAnswers`, `keyword`, or `explanation`.
 * Cleanly abstains (`shouldBuzz: false, spokenAnswer: ""`) instead of fabricating off-entity jargon.
 */
export function planBlindBuzzDecision(opts: {
  ctx: BlindQuestionContext;
  mentalEval?: MentalEvaluation;
  maxWindowMs: number;
  isSteal?: boolean;
  domain?: BotSubjectDomain;
  difficulty?: QuestionDifficultyEstimate;
  seatScore?: number;
  opponents?: OpponentThreatSnapshot[];
  isOpponentDominating?: boolean;
  lookahead?: MatchLookaheadContext;
  rulesetId?: RulesetId;
  pool?: Array<{
    text: string;
    domain: BotSubjectDomain;
    entityType?: QuestionEntityType;
    questionText?: string;
  }>;
  aiResult?: BlindAiReasoningInput | null;
  rng?: () => number;
}): BlindBuzzDecisionResult {
  const rng = opts.rng ?? Math.random;
  const { ctx } = opts;
  const profile = buildProfileFromPersona(ctx.persona, ctx.seatId);
  const mentalEval =
    opts.mentalEval ??
    evaluateBotMentalState(
      profile,
      { ...createInitialMentalState(), mood: ctx.mood ?? "calm" },
      {
        round: ctx.round,
        seatScore: opts.seatScore ?? 100,
        leaderScore: opts.seatScore ?? 100,
        isStealAttempt: Boolean(opts.isSteal),
        isCauHoiPhu: ctx.round === "cauHoiPhu",
      }
    );
  const domain = opts.domain ?? classifyQuestionDomain(ctx.visibleSubject, ctx.questionText);
  const entityType: QuestionEntityType =
    ctx.entityType ??
    opts.aiResult?.entityType ??
    classifyQuestionEntityType(ctx.questionText, ctx.visibleSubject);
  const diff = opts.difficulty ?? estimateBlindQuestionDifficulty(ctx);

  const forbiddenNorm = new Set(
    (ctx.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (ctx.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== entityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );

  const aiCandRaw = String(opts.aiResult?.candidateAnswer ?? "").trim();
  const aiCandNorm = normalizeAnswer(aiCandRaw);
  const aiCandValid =
    Boolean(aiCandRaw) &&
    !isNonAnswerExcuseText(aiCandRaw) &&
    !forbiddenNorm.has(aiCandNorm) &&
    !mismatchedPriorNorm.has(aiCandNorm) &&
    isCandidateCompatibleWithEntity(entityType, aiCandRaw);

  if (opts.aiResult?.shouldPass === true && !aiCandValid) {
    return {
      shouldBuzz: false,
      delayMs: 0,
      spokenAnswer: "",
      confidence: clamp(opts.aiResult.confidence ?? 0.2, 0, 1),
      shouldPass: true,
      entityType,
    };
  }

  let candidate = "";
  if (aiCandValid) {
    candidate = aiCandRaw;
  } else {
    candidate = generateBlindContestantGuess({
      domain,
      mode: "oral",
      questionText: ctx.questionText,
      visibleSubject: ctx.visibleSubject,
      entityType,
      pool: opts.pool,
      priorRoundEntities: ctx.priorRoundEntities,
      allowSkip: true,
      forceConcreteGuess: false,
      difficultyTier: diff.tier,
      aiDistractors: opts.aiResult?.wrongGuesses,
      aiShouldPass: opts.aiResult?.shouldPass,
      forbiddenAnswers: ctx.forbiddenAnswers,
      rng,
    });
  }

  if (
    !candidate ||
    isNonAnswerExcuseText(candidate) ||
    !isCandidateCompatibleWithEntity(entityType, candidate)
  ) {
    return {
      shouldBuzz: false,
      delayMs: 0,
      spokenAnswer: "",
      confidence: clamp(opts.aiResult?.confidence ?? 0.2, 0, 1),
      shouldPass: true,
      entityType,
    };
  }

  const confidence = clamp(
    typeof opts.aiResult?.confidence === "number"
      ? opts.aiResult.confidence
      : aiCandValid
      ? 0.72
      : clamp((profile.knowledge / 100) * 0.65 + (diff.tier === "easy" || diff.tier === "trivial" ? 0.2 : 0), 0.15, 0.85),
    0,
    1
  );
  const look = opts.lookahead ? evaluateMatchLookahead(profile, opts.lookahead) : null;
  if (look?.canCoastSafely && confidence < 0.75) {
    return {
      shouldBuzz: false,
      delayMs: 0,
      spokenAnswer: "",
      confidence,
      shouldPass: true,
      entityType,
    };
  }
  const buzzThreshold = clamp(
    confidence + (profile.boldness / 100 - 0.5) * 0.25 + (opts.isOpponentDominating ? 0.08 : 0),
    0.05,
    0.96
  );
  if (rng() >= buzzThreshold) {
    return {
      shouldBuzz: false,
      delayMs: 0,
      spokenAnswer: "",
      confidence,
      shouldPass: true,
      entityType,
    };
  }

  const speedNorm = clamp(profile.speed / 100, 0, 1);
  const rawDelay = (350 + rng() * 950 - speedNorm * 180) * mentalEval.delayMultiplier * diff.speedMultiplier;
  const delayMs = Math.round(clamp(rawDelay, 120, Math.max(350, opts.maxWindowMs - 220)));
  return {
    shouldBuzz: true,
    delayMs,
    spokenAnswer: candidate,
    confidence,
    shouldPass: false,
    entityType,
  };
}

export interface BlindContestantResponse {
  entityType: QuestionEntityType;
  answer: string;
  spokenText: string;
  shouldSubmit: boolean;
  shouldPass: boolean;
  confidence: number;
}

/**
 * Unified Answer-Blind contestant response decision across all Olympia rounds.
 * Emits natural Vietnamese hesitation/pass when uncertain rather than fabricating off-entity guesses.
 */
export function decideBlindContestantResponse(
  ctx: BlindQuestionContext,
  aiResult?: BlindAiReasoningInput | null,
  opts?: {
    domain?: BotSubjectDomain;
    timerMs?: number;
    veDichOwnerMode?: boolean;
    rapidFire?: boolean;
    pool?: Array<{
      text: string;
      domain: BotSubjectDomain;
      entityType?: QuestionEntityType;
      questionText?: string;
    }>;
    rng?: () => number;
  }
): BlindContestantResponse {
  const rng = opts?.rng ?? Math.random;
  const domain = opts?.domain ?? classifyQuestionDomain(ctx.visibleSubject, ctx.questionText);
  const entityType: QuestionEntityType =
    ctx.entityType ??
    aiResult?.entityType ??
    classifyQuestionEntityType(ctx.questionText, ctx.visibleSubject);

  if (ctx.round === "vcnv" || ctx.round === "tangToc") {
    const typed = planBlindTypedContestantAnswer({
      ctx,
      timerMs: opts?.timerMs ?? (ctx.round === "vcnv" ? 15000 : 30000),
      domain,
      pool: opts?.pool,
      aiResult,
      rng,
    });
    return {
      entityType: typed.entityType,
      answer: typed.initialText,
      spokenText: typed.initialText,
      shouldSubmit: typed.shouldSubmit,
      shouldPass: typed.shouldPass,
      confidence: typed.confidence,
    };
  }

  const diff = estimateBlindQuestionDifficulty(ctx);
  const forbiddenNorm = new Set(
    (ctx.forbiddenAnswers ?? []).map((f) => normalizeAnswer(f)).filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (ctx.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== entityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );

  const aiCandRaw = String(aiResult?.candidateAnswer ?? "").trim();
  const aiCandNorm = normalizeAnswer(aiCandRaw);
  const aiCandValid =
    Boolean(aiCandRaw) &&
    !isNonAnswerExcuseText(aiCandRaw) &&
    !forbiddenNorm.has(aiCandNorm) &&
    !mismatchedPriorNorm.has(aiCandNorm) &&
    isCandidateCompatibleWithEntity(entityType, aiCandRaw);

  if (aiResult?.shouldPass === true && !aiCandValid) {
    const passPhrases = opts?.veDichOwnerMode
      ? ["Em không chắc lắm ạ!", "Em chưa nhớ chính xác ạ!", "Em chưa rõ lắm ạ!"]
      : ["Em chưa nhớ ra ạ!", "Câu này em xin bỏ qua ạ!", "Em không chắc lắm ạ!"];
    const spoken = passPhrases[Math.floor(rng() * passPhrases.length)];
    return {
      entityType,
      answer: "",
      spokenText: spoken,
      shouldSubmit: false,
      shouldPass: true,
      confidence: clamp(aiResult.confidence ?? 0.2, 0, 1),
    };
  }

  const guess = aiCandValid
    ? aiCandRaw
    : generateBlindContestantGuess({
        domain,
        mode: "oral",
        questionText: ctx.questionText,
        visibleSubject: ctx.visibleSubject,
        entityType,
        pool: opts?.pool,
        priorRoundEntities: ctx.priorRoundEntities,
        difficultyTier: diff.tier,
        veDichOwnerMode: opts?.veDichOwnerMode,
        aiDistractors: aiResult?.wrongGuesses,
        aiShouldPass: aiResult?.shouldPass,
        forbiddenAnswers: ctx.forbiddenAnswers,
        rng,
      });

  const isPass = !guess || isNonAnswerExcuseText(guess);
  const confidence = clamp(
    typeof aiResult?.confidence === "number"
      ? aiResult.confidence
      : isPass
      ? 0.2
      : aiCandValid
      ? 0.78
      : 0.52,
    0,
    1
  );
  const spokenText = isPass
    ? guess || "Em chưa nhớ ra ạ!"
    : formatNaturalSpokenAnswer({
        rawAnswer: guess,
        isCorrect: false,
        mood: ctx.mood ?? "calm",
        rapidFire: opts?.rapidFire,
        hesitant: confidence < 0.45,
        confidence,
        round: ctx.round,
        questionText: ctx.questionText,
        rng,
      });

  return {
    entityType,
    answer: isPass ? "" : guess,
    spokenText,
    shouldSubmit: !isPass,
    shouldPass: isPass,
    confidence,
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
        // When Center Piece #5 covers the central subject, only emit a tentative speculation
        // if the unoccluded outer ratio/edge density is genuinely informative; otherwise omit
        // so the bot never hallucinates occluded center content.
        if (idx < 4 && centerCovered) {
          const patchClarity = clamp(meanPatchEdge / 26, 0, 1);
          const hasDistinctDetail =
            meanPatchEdge >= 12.5 &&
            patchClarity >= 0.42 &&
            (warmAccent / patchSamples > 0.04 ||
              (brightPixels / patchSamples > 0.16 && avgLum < 120) ||
              patchEdgeV > patchEdgeH * 1.32 ||
              patchEdgeH > patchEdgeV * 1.32 ||
              meanPatchEdge > 15);
          if (hasDistinctDetail) {
            visualClues.push(`phần rìa ${label} (khi ô trung tâm còn che) mới chỉ gợi đoán có ${strokeDesc} trên ${bgDesc}`);
          }
        } else {
          visualClues.push(`${label} với ${strokeDesc} trên ${bgDesc}`);
        }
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
  keywordLength?: number;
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
  // Algorithm 1b (VCNV Memory Window): Weak bots (L < 0.5) retain only 1-2 opened rows; strong bots (L >= 0.8) retain all.
  const botSkillLevel = normalizeBotSkillLevel(opts.profile.knowledge);
  const rememberedRowTexts = opts.openedRowTexts
    ? filterVcnvMemoryWindow(
        opts.openedRowTexts,
        botSkillLevel,
        `vcnv-mem|${opts.profile.seatId}|${opts.keyword}`
      )
    : undefined;
  const effectiveOpenedRowsCount =
    rememberedRowTexts !== undefined
      ? rememberedRowTexts.length
      : botSkillLevel < 0.5
      ? Math.min(opts.openedRowsCount, 2)
      : opts.openedRowsCount;

  const visual = analyzeVisualClueState({
    piecesRevealed: pieces,
    openedRowsCount: effectiveOpenedRowsCount,
    openedRowTexts: rememberedRowTexts,
    keyword: opts.keyword,
    patchClarity: opts.patchClarity,
  });

  const knowledgeNorm = clamp(opts.profile.knowledge / 100, 0, 1);
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: "vcnv",
    mood: opts.mentalEval.mental.mood,
    isTrailing: (opts.leaderScore ?? 0) - (opts.seatScore ?? 0) >= 35,
  });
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
  const vcnvDomain = classifyQuestionDomain(undefined, rowContextText || "vcnv");
  const cnvDifficultyTier: QuestionDifficultyTier =
    singleRowQuestionRiskMode || (opts.openedRowsCount === 0 && !hasAnyPiece)
      ? "extreme"
      : opts.openedRowsCount + (hasAnyPiece ? 1 : 0) <= 1 || visual.evidenceScore < 0.36
      ? "hard"
      : visual.evidenceScore < 0.65
      ? "medium"
      : "easy";

  // Build strictly PUBLIC forbidden set: opened rows + previously tried wrong CNV guesses (NO unopened rows!)
  const forbiddenClean = new Set<string>();
  for (const w of opts.openedRowTexts || []) {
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
      const candidate = generateBlindContestantGuess({
        domain: vcnvDomain,
        mode: "vcnv",
        questionText: rowContextText,
        vcnvTargetLength: opts.keywordLength ?? cleanVcnvWord(opts.keyword || "").length,
        vcnvOpenedWords: opts.openedRowTexts,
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
  const actualWin =
    willBeCorrect || (Boolean(opts.keyword) && cleanVcnvWord(wrongCnvKeyword) === cleanVcnvWord(opts.keyword));
  const spokenKeyword = actualWin ? opts.keyword.toUpperCase() : wrongCnvKeyword;

  return { shouldRing: true, delayMs, willBeCorrect: actualWin, spokenKeyword };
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

  const style = resolveEffectivePlaystyle(opts.profile, {
    round: "veDich",
    mood: opts.mentalEval.mental.mood,
    isTrailing: scoreGap >= 30,
    isLeading: leadOverRunnerUp >= 25,
  });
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
  const mid = sortedOpts.length <= 2 ? low : (sortedOpts[Math.floor(sortedOpts.length / 2)] ?? low);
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

  // Ruleset-aware min/max point boundary tactics:
  // If chasing a deficit exceeding the minimum package ceiling, automatically escalate to high-value questions!
  const minPkgFloor = look?.minPackagePoints ?? low * count;
  const maxPkgCeil = look?.maxPackagePoints ?? high * count;
  if (scoreGap >= Math.max(65, maxPkgCeil - low)) {
    return Array.from({ length: count }, () => high);
  }
  if (scoreGap >= minPkgFloor && count >= 2 && low < high) {
    // Minimum package cannot mathematically catch the leader -> blend in maxQuestionPoints!
    const needExtra = scoreGap - minPkgFloor;
    const highNeeded = Math.min(count, Math.max(1, Math.ceil(needExtra / Math.max(1, high - low))));
    return [
      ...Array.from({ length: count - highNeeded }, () => low),
      ...Array.from({ length: highNeeded }, () => high),
    ];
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
  const style = resolveEffectivePlaystyle(opts.profile, {
    round: "veDich",
    traits: opts.traits,
    mood: opts.mentalEval.mental.mood,
    isTrailing: gapToLeader >= 30,
    isLeading: leadOverRunnerUp >= 35,
  });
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
