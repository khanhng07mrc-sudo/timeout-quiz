import type { KdZoneId, OlympiaQuestionSet, VdZoneId } from "./types";

export type BankTaxonomyProfileId =
  | "mrc_ftu"
  | "quan_ly_hoc"
  | "bac_ai"
  | "k12_olympia"
  | "custom_mixed";

export interface BankTaxonomyProfile {
  id: BankTaxonomyProfileId;
  label: string;
  canonicalSubjects: readonly string[];
  preserveCustomLabels: boolean;
}

export const BANK_TAXONOMY_PROFILES: Record<BankTaxonomyProfileId, BankTaxonomyProfile> = {
  mrc_ftu: {
    id: "mrc_ftu",
    label: "Nghiên cứu Thị trường · MRC FTU",
    canonicalSubjects: [
      "Nghiên cứu TT",
      "Marketing",
      "Thống kê",
      "Dữ liệu",
      "Hành vi",
      "Thương hiệu",
      "Kinh tế số",
      "Chiến lược",
      "Kinh tế",
      "Thương mại điện tử",
      "Tiếng Anh",
      "Âm thanh",
      "MRC FTU",
    ],
    preserveCustomLabels: true,
  },
  quan_ly_hoc: {
    id: "quan_ly_hoc",
    label: "Quản lý học",
    canonicalSubjects: [
      "Đại cương quản lý",
      "Lập kế hoạch",
      "Tổ chức",
      "Lãnh đạo",
      "Kiểm soát",
      "Ra quyết định",
      "Quản trị nhân lực",
    ],
    preserveCustomLabels: true,
  },
  bac_ai: {
    id: "bac_ai",
    label: "Đấu thầu & Thủy điện Bác Ái",
    canonicalSubjects: [
      "Pháp lý Đấu thầu",
      "Kỹ thuật Thủy điện",
      "Tài chính - Hợp đồng",
      "An toàn - Môi trường",
      "Năng lượng",
    ],
    preserveCustomLabels: true,
  },
  k12_olympia: {
    id: "k12_olympia",
    label: "Phổ thông Chuẩn O13–O27",
    canonicalSubjects: [
      "Toán",
      "Lý",
      "Hóa",
      "Sinh",
      "Văn",
      "Sử",
      "Địa",
      "Thể thao",
      "Nghệ thuật",
      "Tiếng Anh",
      "Lĩnh vực khác",
    ],
    preserveCustomLabels: false,
  },
  custom_mixed: {
    id: "custom_mixed",
    label: "Bộ đề tự soạn / Chuyên đề",
    canonicalSubjects: [],
    preserveCustomLabels: true,
  },
};

function foldViLower(raw?: string | null): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .trim();
}

export function detectBankTaxonomyProfile(set?: Pick<OlympiaQuestionSet, "id" | "name" | "khoiDong" | "veDich"> | null): BankTaxonomyProfile {
  const idStr = foldViLower(set?.id);
  const nameStr = foldViLower(set?.name);
  if (idStr.includes("mrc") || nameStr.includes("mrc") || nameStr.includes("nghien cuu thi truong")) {
    return BANK_TAXONOMY_PROFILES.mrc_ftu;
  }
  if (idStr.includes("quan_ly") || nameStr.includes("quan ly hoc")) {
    return BANK_TAXONOMY_PROFILES.quan_ly_hoc;
  }
  if (idStr.includes("bacai") || idStr.includes("bac_ai") || nameStr.includes("bac ai") || nameStr.includes("dau thau")) {
    return BANK_TAXONOMY_PROFILES.bac_ai;
  }
  if (
    idStr.includes("sample") ||
    idStr.includes("o25_o26") ||
    idStr.includes("standard") ||
    nameStr.includes("chuan olympia") ||
    nameStr.includes("o25") ||
    nameStr.includes("o26")
  ) {
    return BANK_TAXONOMY_PROFILES.k12_olympia;
  }

  // Detect specialized custom banks by inspecting existing domain labels in the deck
  const allSubjects = new Set<string>();
  for (const arr of Object.values(set?.khoiDong?.solo ?? {})) {
    for (const q of arr ?? []) if (q?.subject) allSubjects.add(foldViLower(q.subject));
  }
  for (const q of set?.khoiDong?.shared ?? []) {
    if (q?.subject) allSubjects.add(foldViLower(q.subject));
  }
  const joined = Array.from(allSubjects).join(" ");
  if (/(marketing|nghien cuu tt|thuong hieu|du lieu|thong ke|hanh vi|mrc)/.test(joined)) {
    return BANK_TAXONOMY_PROFILES.mrc_ftu;
  }
  if (/(quan ly|ke hoach|to chuc|lanh dao|kiem soat|chuong )/.test(joined)) {
    return BANK_TAXONOMY_PROFILES.quan_ly_hoc;
  }
  if (allSubjects.size > 0) {
    // Check if mostly custom specialized labels rather than K12 standard subjects
    const k12Norms = new Set(BANK_TAXONOMY_PROFILES.k12_olympia.canonicalSubjects.map((x) => foldViLower(x)));
    const nonK12Count = Array.from(allSubjects).filter((s) => !k12Norms.has(s)).length;
    if (nonK12Count >= 2) {
      return BANK_TAXONOMY_PROFILES.custom_mixed;
    }
  }
  return BANK_TAXONOMY_PROFILES.k12_olympia;
}

const MRC_SUBJECT_ALIASES: Array<{ pattern: RegExp; canonical: string; kdZone: KdZoneId; vdZone: VdZoneId }> = [
  { pattern: /(mrc|ftu|ngoai thuong)/, canonical: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC" },
  { pattern: /(nghien cuu|khao sat|phong van|focus group|idi|insight|desk research|fieldwork)/, canonical: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH" },
  { pattern: /(thong ke|xac suat|kiem dinh|cronbach|anova|chi-square|p-value|trung vi|do lech|nps|sample|co mau)/, canonical: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN" },
  { pattern: /(du lieu|data|sql|python|pandas|excel|power bi|tableau|nosql|json|crm|cdp|kpi|okr|etl|histogram|box plot)/, canonical: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN" },
  { pattern: /(hanh vi|tam ly|maslow|thuyet trien vong|mo neo|chim moi|hawthorne|dong co|fomo|halo|ikea|thiet ke lua chon|nudge)/, canonical: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH" },
  { pattern: /(thuong hieu|brand|logo|khau hieu|slogan|dinh vi|nhan dien|tai san thuong hieu|co-branding|rebranding)/, canonical: "Thương hiệu", kdZone: "ARTS_SPORTS", vdZone: "HBC" },
  { pattern: /(kinh te so|thuong mai dien tu|tmdt|tmdT|livestream|shoppertainment|tiktok|shopee|saas|mvp|pmf|digital|ga4|seo|sem|ctr|roas|cpc|cpa|dau|mau|arPU|gmv|drop)/, canonical: "Kinh tế số", kdZone: "MATH_IT", vdZone: "HBC" },
  { pattern: /(chien luoc|porter|swot|pestel|bcg|ansoff|dai duong xanh|blue ocean|chuoi gia tri)/, canonical: "Chiến lược", kdZone: "SOCIAL_SCI", vdZone: "KHXH" },
  { pattern: /(marketing|4p|7p|4c|4e|stp|aida|aarrr|usp|posm|tvc|imc|peso|kol|koc|ugc|affiliate|pr|khuyen mai|dinh gia|ban hang)/, canonical: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC" },
  { pattern: /(kinh te|thi truong|hoa von|chi phi|loi nhuan|doanh thu|lam phat|cpi|gdp|fdi|fta|esg|sme|pmi|tai chinh|ban le|gt|mt|fmcg|horeca|xuat khau)/, canonical: "Kinh tế & Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH" },
  { pattern: /(tieng anh|english|in english|word of mouth|sample size|market share|gross margin|ux|ui|benchmark)/, canonical: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC" },
  { pattern: /(am thanh|sonic|audio|nhac hieu|morse|the thao|super bowl|nghe thuat|cannes|mau sac|ty le vang)/, canonical: "Âm thanh & Văn hóa", kdZone: "ARTS_SPORTS", vdZone: "HBC" },
];

/**
 * Resolves a consistent, domain-authentic `subject`, `kdZone`, and `vdZone` for a question
 * given its parent QuestionSet's specialized taxonomy profile (never flattening specialized domains
 * into `"Lĩnh vực khác"` unless the question genuinely belongs there).
 */
export function resolveSpecializedTaxonomy(
  rawSubject: string | undefined,
  qText: string,
  aText: string,
  profile: BankTaxonomyProfile
): { subject: string; kdZone: KdZoneId; vdZone: VdZoneId } | null {
  if (!profile.preserveCustomLabels) return null;

  const subjClean = String(rawSubject ?? "").trim();
  const subjFold = foldViLower(subjClean);
  const combinedFold = foldViLower(`${subjClean} ${qText} ${aText}`);

  if (profile.id === "mrc_ftu") {
    // 1. Direct canonical / alias match on declared subject first
    for (const rule of MRC_SUBJECT_ALIASES) {
      if (subjFold && rule.pattern.test(subjFold)) {
        return { subject: rule.canonical, kdZone: rule.kdZone, vdZone: rule.vdZone };
      }
    }
    // 2. Fallback to question+answer semantic matching inside MRC domain
    for (const rule of MRC_SUBJECT_ALIASES) {
      if (rule.pattern.test(combinedFold)) {
        return { subject: rule.canonical, kdZone: rule.kdZone, vdZone: rule.vdZone };
      }
    }
    if (subjClean && !["linh vuc khac", "hbc", "khac", "general"].includes(subjFold)) {
      return { subject: subjClean, kdZone: "GENERAL", vdZone: "HBC" };
    }
    return { subject: "Nghiên cứu & Thị trường", kdZone: "GENERAL", vdZone: "HBC" };
  }

  // Other specialized / custom sets (`quan_ly_hoc`, `bac_ai`, `custom_mixed`): preserve clean author labels!
  if (subjClean && !["linh vuc khac", "khac", "general", "hbc"].includes(subjFold)) {
    const kdZone: KdZoneId = /(toan|tinh|so lieu|thong ke|tai chinh|tin)/.test(subjFold)
      ? "MATH_IT"
      : /(ly|hoa|sinh|ky thuat|cong nghe|nang luong|thuy dien|an toan)/.test(subjFold)
      ? "NATURAL_SCI"
      : /(anh|english)/.test(subjFold)
      ? "FOREIGN_LANG"
      : /(nhac|nghe thuat|the thao|am thanh)/.test(subjFold)
      ? "ARTS_SPORTS"
      : "SOCIAL_SCI";
    const vdZone: VdZoneId =
      kdZone === "MATH_IT" || kdZone === "NATURAL_SCI"
        ? "KHTN"
        : kdZone === "SOCIAL_SCI"
        ? "KHXH"
        : "HBC";
    return { subject: subjClean, kdZone, vdZone };
  }
  return null;
}
