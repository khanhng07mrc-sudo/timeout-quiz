/**
 * Olympia Text-to-Speech (TTS) Engine & Dual-MC Broadcast Script System
 *
 * - Multi-role Voice Acting: Khánh Vy (Female, pitch 1.12) & Ngọc Huy (Male, pitch 0.88)
 * - Dual-engine playback:
 *     1. Server TTS (`POST /api/olympia/tts`) -> WebAudio `AudioContext` + `GainNode` (with `HTMLAudioElement` secondary)
 *     2. Automatic browser `window.speechSynthesis` fallback on server failure/503/offline
 * - 3D MC Lip-Sync Event (`__olympiaTtsSpeaker` + `CustomEvent("olympia:tts-speaker")`)
 * - Season-Aware Speed Separation:
 *     * Question reading: O20-O22 rapid-fire (1.40x) vs O23-O27 ~5s cadence (1.08x)
 *     * Narration / greetings / results / ceremonies: lively broadcast cadence (~1.04-1.06x)
 *     * Host `baseRate` scaling (0.75..1.5, clamped to [0.5, 2.0])
 * - Auto English detection & mixed Vietnamese/English clause segmentation
 * - Word/phrase-boundary natural stop + KD/CHP ~500ms reflex pause & Về Đích 2500ms dramatic steal delay
 * - Complete R2 ceremonial scripts, R6 manual TS1->TSX post-match summary, R8 modular award tiers
 * - Strict 6-mode per-turn MC alternation, hype fillers, data-grounded explanations, VCNV/TT grouping & typo checks
 */

import type { CustomTtsScriptConfig, McVoiceCloneConfig, McVoiceCustomization, RulesetId } from "./types";
import { RULESETS, tangTocCentiseconds, tangTocTierPoints } from "./rulesets";
import {
  resolveContestantVoiceSpec,
  type BotMood,
  type ContestantVoicePersonaId,
} from "./bot-engine";
import {
  applyChannelRoutingGraph,
  createChannelRoutingGraph,
  getStoredOlympiaAudioChannel,
  type ChannelRoutingGraph,
  type OlympiaAudioChannel,
} from "./audio-channel";

export type MCRole = "khanh_vy" | "ngoc_huy" | "khanhVy" | "ngocHuy" | "auto" | "random";
export type DualMcRole = "khanh_vy" | "ngoc_huy";
export type TtsLang = "vi" | "en";
export type TtsEngineMode = "server" | "webspeech";
export type TtsSpeedCategory = "question" | "narration";
export type ActiveTtsSpeaker = DualMcRole | null;

export type TTSSegment =
  | "intro_greeting"
  | "round_intro"
  | "question"
  | "result"
  | "buzzer"
  | "steal_callout"
  | "answers_summary"
  | "time_callout"
  | "cnv_bell"
  | "cnv_congratulate"
  | "cnv_elimination"
  | "lobby_greeting"
  | "opening_duo"
  | "contestant_intro"
  | "breather"
  | "ready_check"
  | "round_transition"
  | "score_summary"
  | "post_match_summary"
  | "final_awards"
  | "closing_farewell"
  | "hype_filler"
  | "explain_answer"
  | "explanation"
  | "vcnv_row_prompt"
  | "package_intro";

export interface SpeakTTSOptions {
  role?: MCRole;
  season?: string;
  segment?: TTSSegment;
  seatId?: number;
  round?: string;
  segIdx?: number;
  rowIdx?: number;
  qIdx?: number;
  turnIdx?: number;
  segKind?: "solo" | "shared" | "turn";
  sharedStartSegIdx?: number;
  lastSoloSegIdx?: number;
  randomRole?: boolean;
  isConsecutive?: boolean;
  delayMs?: number;
  baseRate?: number;
  lang?: "vi" | "en" | "auto";
  speedCategory?: TtsSpeedCategory;
  preferServer?: boolean;
  engine?: "server" | "webspeech" | "auto";
  pitch?: number | string;
  voice?: string;
  voiceConfig?: McVoiceCustomization;
  noCancel?: boolean;
  queueAfterActive?: boolean;
  allowRepeat?: boolean;
  rulesetId?: RulesetId;
  seatCount?: number;
  tangTocTimers?: number[];
  vars?: Record<string, string | number | undefined | null>;
  deterministic?: boolean;
  onEnd?: () => void;
  onError?: (err: unknown) => void;
}

export interface ContestantSubmissionItem {
  seat: number;
  name: string;
  answer: string;
  ms?: number;
  noAnswer?: boolean;
}

export interface GroupedAnswerItem {
  normalizedAnswer: string;
  displayAnswer: string;
  contestantNames: string[];
  isSpellingError: boolean;
  isNoAnswer: boolean;
  minMs?: number;
}

export interface TtsEngineStatus {
  mode: TtsEngineMode;
  lastFallbackReason: string | null;
  lastUpdatedAt: number;
  serverCooldownUntil: number;
}

export interface TtsTransportConfig {
  endpoint?: string;
  timeoutMs?: number;
  cooldownMs?: number;
  fetchImpl?: typeof fetch;
}

export interface LanguageSpeechSegment {
  text: string;
  lang: TtsLang;
  blankCueBefore?: boolean;
  pauseBeforeBlankMs?: number;
  blankCueAfter?: boolean;
  pauseAfterBlankMs?: number;
}

export interface QuestionBlankPart {
  text: string;
  blankBefore?: boolean;
  blankAfter?: boolean;
}

export interface TtsBlankCueDetail {
  cueId: string;
  blankIndex: number;
  hasMoreAfter?: boolean;
  round?: string;
  qIdx?: number;
  rowIdx?: number;
}

export type TtsSegmentKind =
  | "narration"
  | "greeting"
  | "hype"
  | "contestant_intro"
  | "breather"
  | "ready_check"
  | "round_transition"
  | "summary_item"
  | "summary_commentary"
  | "post_match_opening"
  | "post_match_item"
  | "award_item"
  | "tie_notice"
  | "farewell";

export type OlympiaAwardAudioTrack =
  | "6_NhacKhac/summary_rank_1"
  | "6_NhacKhac/summary_rank_2"
  | "6_NhacKhac/summary_rank_3"
  | "6_NhacKhac/summary_rank_4"
  | "6_NhacKhac/prize_award"
  | "6_NhacKhac/ending_music";

export type OlympiaAwardScriptTier = "third" | "second" | "first" | "closing";

export interface DualMcScriptSegment {
  role: DualMcRole;
  text: string;
  kind: TtsSegmentKind;
  pauseAfterMs?: number;
  seatId?: number;
  lang?: "vi" | "en" | "auto";
  audioTrack?: OlympiaAwardAudioTrack;
  playbackRate?: number;
  pitchRate?: number;
  rank?: number;
  awardLabel?: string;
}

export interface ContestantScriptInput {
  id: number;
  name: string;
  school?: string;
  score: number;
  approved?: boolean;
}

export interface OlympiaRankedContestant {
  seat: ContestantScriptInput;
  rank: number;
  position: number;
  awardLabel: "Quán quân" | "Giải Nhì" | "Giải Ba" | "Đồng Giải Ba";
  spokenAwardLabel: string;
  audioTrack:
    | "6_NhacKhac/summary_rank_1"
    | "6_NhacKhac/summary_rank_2"
    | "6_NhacKhac/summary_rank_3"
    | "6_NhacKhac/summary_rank_4";
  playbackRate: number;
  pitchRate: number;
}

export const VARIABLE_ALIAS_MAP: Record<string, string[]> = {
  tenThiSinh: ["tenThiSinh", "name", "contestantName", "ten"],
  tenTruong: ["tenTruong", "school", "schoolName", "truong"],
  diemSo: ["diemSo", "score", "points", "diem"],
  thuHang: ["thuHang", "rank", "hang"],
  thayDoiHang: ["thayDoiHang", "rankChange", "thayDoi"],
  thoiGianConLai: ["thoiGianConLai", "timeLeft", "remainingTime", "thoiGian"],
  dapAnDung: ["dapAnDung", "correctAnswer", "answer", "dapAn"],
  tenPhong: ["tenPhong", "roomName"],
  soChuCai: ["soChuCai", "letterCount"],
  soHangNgang: ["soHangNgang", "rowNumber"],
  soGiayNhanhNhat: ["soGiayNhanhNhat", "fastestSeconds"],
  tenNhanhNhat: ["tenNhanhNhat", "fastestContestant"],
  soThuTu: ["soThuTu", "orderNumber"],
  noiDungCauHoi: ["noiDungCauHoi", "questionContent", "content"],
  viTri: ["viTri", "soGhe", "seatNumber", "position"],
  tenGiaiBa: ["tenGiaiBa", "thirdPlaceName"],
  diemGiaiBa: ["diemGiaiBa", "thirdPlaceScore"],
  tenGiaiNhi: ["tenGiaiNhi", "secondPlaceName"],
  tenTruongGiaiNhi: ["tenTruongGiaiNhi", "secondPlaceSchool"],
  diemGiaiNhi: ["diemGiaiNhi", "secondPlaceScore"],
  tenQuanQuan: ["tenQuanQuan", "championName", "firstPlaceName"],
  tenTruongQuanQuan: ["tenTruongQuanQuan", "championSchool", "firstPlaceSchool"],
  diemQuanQuan: ["diemQuanQuan", "championScore", "firstPlaceScore"],
};

/**
 * Standard Default Olympia Broadcast Scripts (VTV3 format)
 */
export const DEFAULT_OLYMPIA_SCRIPTS: CustomTtsScriptConfig = {
  lobbyGreeting: [
    "Chào mừng các bạn thí sinh và quý vị khán giả đã đến với trường quay S14 của Đường lên đỉnh Olympia! Trận đấu {tenPhong} sẽ chính thức bắt đầu trong ít phút nữa. Các bạn hãy kiểm tra lại đường truyền, thiết bị và chuẩn bị tinh thần thật sẵn sàng nhé!",
    "Xin chào mừng tất cả các bạn đã có mặt tại trường quay Đường lên đỉnh Olympia. Hãy chuẩn bị tinh thần thật sẵn sàng để bước vào hành trình chinh phục đỉnh núi tri thức!",
  ],
  openingDuo: {
    khanhVy: "Xin nhiệt liệt chào đón quý vị khán giả và các bạn đang theo dõi cuộc thi Đường lên đỉnh Olympia ngày hôm nay!",
    ngocHuy: "Đúng vậy thưa quý vị, 4 nhà leo núi của chúng ta hôm nay đã sẵn sàng, tràn đầy tự tin và quyết tâm để chinh phục đỉnh núi tri thức và chiếc Vòng nguyệt quế vinh quang!",
  },
  contestantIntroPattern: "Xin được giới thiệu thí sinh {tenThiSinh} đến từ trường {tenTruong}.",
  roundIntros: {
    khoiDongSolo: "Và ngay bây giờ, chúng ta sẽ cùng bước vào phần thi đầu tiên mang tên Khởi Động! Người đầu tiên bước vào lượt thi cá nhân là bạn {tenThiSinh} đến từ trường {tenTruong}. Bạn sẽ có 6 câu hỏi để ghi những điểm số đầu tiên. Chúc bạn thật tự tin, bình tĩnh và có một màn khởi động thành công rực rỡ!",
    khoiDongShared: "Và bây giờ là lượt thi Khởi Động chung! Các bạn thí sinh hãy chuẩn bị sẵn sàng tay trên bàn phím chuông, chúc cả 4 bạn sẽ có một màn khởi động thật suôn sẻ, bứt phá và giành được thật nhiều điểm số!",
    khoiDong: "Và ngay bây giờ, chúng ta sẽ cùng bước vào phần thi đầu tiên mang tên Khởi Động!",
    vuotChuongNgaiVat: "Chào mừng quý vị và các bạn đến với phần thi thứ hai: Vượt chướng ngại vật! Hôm nay, các thí sinh phải vượt qua một Chướng ngại vật và tìm ra một từ chìa khóa gồm có {soChuCai} {donViTuKhoa}. Chúc các bạn thi đấu thật tập trung và bản lĩnh!",
    tangToc: "Cơ hội nâng cao điểm số và tạo ra bước ngoặt đang chờ đón 4 thí sinh ở phần thi thứ ba: Tăng tốc! Có 4 câu hỏi với thời gian suy nghĩ lần lượt là 10, 20, 30 và 40 giây. Các bạn hãy tận dụng tối đa từng phần trăm giây để giành lấy số điểm tối đa 40, 30, 20 và 10 điểm nhé!",
    veDich: "Và bây giờ là phần thi quyết định, phần thi cuối cùng của trận đấu: Về Đích! Nơi thể hiện bản lĩnh, chiến thuật và ý chí kiên định của các nhà leo núi. Điểm số hoàn toàn có thể thay đổi sau từng câu hỏi!",
    cauHoiPhu: "Do có sự bằng điểm ở vị trí phân định, chúng ta sẽ bước vào phần thi Câu hỏi phụ để tìm ra người chiến thắng xứng đáng!",
  },
  correctResponses: [
    "Chính xác! Thêm 10 điểm!",
    "Rất chuẩn xác!",
    "Câu trả lời hoàn toàn chính xác!",
    "{dapAnDung}? Vâng, hoàn toàn chính xác!",
    "{dapAnDung}! Đúng rồi!",
    "{dapAnDung} chính là câu trả lời chính xác!",
  ],
  wrongResponses: [
    "{dapAnDung} mới là đáp án chính xác, rất tiếc!",
    "Rất tiếc, câu trả lời đúng phải là {dapAnDung}.",
    "Chưa đúng rồi, đáp án là {dapAnDung}.",
    "Không phải, phải là {dapAnDung}.",
  ],
  postMatchOpening: "Kính thưa quý vị khán giả và các bạn, những giây phút thi đấu căng thẳng, kịch tính và đầy cảm xúc của trận đấu ngày hôm nay đã chính thức khép lại. Bây giờ, chúng ta hãy cùng nhìn lại điểm số chung cuộc và vinh danh những nhà leo núi xuất sắc nhất!",
  awardTiers: {
    third: "Xin được chúc mừng và trao Giải Ba của cuộc thi hôm nay cho bạn {tenGiaiBa} với tổng số điểm là {diemGiaiBa} điểm!",
    second: "Và xin được vinh danh Giải Nhì thuộc về bạn {tenGiaiNhi} đến từ trường {tenTruongGiaiNhi} với số điểm rất ấn tượng: {diemGiaiNhi} điểm!",
    first: "Và bây giờ, khoảnh khắc được mong đợi nhất... Xin nhiệt liệt chúc mừng Quán quân của Đường lên đỉnh Olympia tuần này, chủ nhân của chiếc Vòng nguyệt quế vinh quang: Bạn {tenQuanQuan} đến từ {tenTruongQuanQuan} với {diemQuanQuan} điểm!",
  },
  closingFarewell: [
    "Một trận đấu vô cùng xuất sắc và xứng đáng. Xin cảm ơn quý vị khán giả đã luôn đồng hành, cổ vũ nhiệt tình cho các nhà leo núi của chúng ta!",
    "Hẹn gặp lại quý vị khán giả và các bạn trong những cuộc tranh tài tiếp theo của Đường lên đỉnh Olympia! Xin kính chào tạm biệt và hẹn gặp lại!",
  ],
  mcVoiceConfig: {
    khanhVy: { pitch: 1.12, rate: 1.05 },
    ngocHuy: { pitch: 0.88, rate: 1.04 },
  },
};

let activeCustomTtsScripts: CustomTtsScriptConfig | null = null;

export function setGlobalCustomTtsScripts(scripts: CustomTtsScriptConfig | null): void {
  activeCustomTtsScripts = scripts;
}

export function getGlobalCustomTtsScripts(): CustomTtsScriptConfig | null {
  return activeCustomTtsScripts;
}

export function interpolateTemplate(
  template: string,
  vars: Record<string, string | number | undefined | null>
): string {
  if (!template) return "";
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    // 1. Direct lookup
    if (vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    // 2. Alias resolution
    for (const [canonical, aliases] of Object.entries(VARIABLE_ALIAS_MAP)) {
      if (aliases.includes(key) || canonical === key) {
        for (const alias of aliases) {
          if (vars[alias] !== undefined && vars[alias] !== null) {
            return String(vars[alias]);
          }
        }
      }
    }
    // 3. Retain unprovided token safely
    return match;
  });
}

export interface AwardCeremonyStep {
  rank: number;
  position: number;
  awardLabel: "Quán quân" | "Giải Nhì" | "Giải Ba" | "Đồng Giải Ba";
  seatIds: number[];
  audioTrack: OlympiaAwardAudioTrack;
  playbackRate: number;
  pitchRate: number;
}

export interface AwardCeremonyPlan {
  isTieForFirst: boolean;
  tiedLeaderIds: number[];
  rankings: OlympiaRankedContestant[];
  steps: AwardCeremonyStep[];
  segments: DualMcScriptSegment[];
}

export interface DualMcSpeakOptions {
  season?: string;
  baseRate?: number;
  preferServer?: boolean;
  engine?: "server" | "webspeech" | "auto";
  queueAfterActive?: boolean;
  noCancel?: boolean;
  onSegmentStart?: (segment: DualMcScriptSegment, index: number) => void;
  onEnd?: () => void;
}

export type HypeFillerCategory =
  | "streak"
  | "steal"
  | "big_points"
  | "dramatic"
  | "encouragement";

export const TTS_BASE_RATE_MIN = 0.75;
export const TTS_BASE_RATE_MAX = 1.5;
export const TTS_BASE_RATE_DEFAULT = 1.0;

export const KD_CHP_REFLEX_PAUSE_MS = 500;
export const KD_CHP_POST_BELL_CALLOUT_MS = 500;
export const VE_DICH_DRAMATIC_STEAL_DELAY_MS = 2500;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function normalizeDualRole(role?: MCRole): DualMcRole | null {
  if (!role || role === "auto" || role === "random") return null;
  if (role === "khanhVy" || role === "khanh_vy") return "khanh_vy";
  if (role === "ngocHuy" || role === "ngoc_huy") return "ngoc_huy";
  return null;
}

export function pickRandomMCRole(rng: () => number = Math.random): DualMcRole {
  return rng() < 0.5 ? "khanh_vy" : "ngoc_huy";
}

// ============================================================================
// 1. Vietnamese Broadcast Normalization & Answer Summarization
// ============================================================================

const VIETNAMESE_LETTER_MAP: Record<string, string> = {
  A: "A",
  Ă: "Á",
  Â: "Ớ",
  B: "Bê",
  C: "Xê",
  D: "Dê",
  Đ: "Đê",
  E: "E",
  Ê: "Ê",
  F: "Ép",
  G: "Giê",
  H: "Hát",
  I: "I",
  J: "Gi",
  K: "Ca",
  L: "E-lờ",
  M: "Em-mờ",
  N: "En-nờ",
  O: "O",
  Ô: "Ô",
  Ơ: "Ơ",
  P: "Pê",
  Q: "Quy",
  R: "E-rờ",
  S: "Ét",
  T: "Tê",
  U: "U",
  Ư: "Ư",
  V: "Vê",
  W: "Vê-kép",
  X: "Ích",
  Y: "Y",
  Z: "Dét",
};

function spellVietnameseLetters(letters: string): string {
  return Array.from(letters.toUpperCase())
    .map((ch) => VIETNAMESE_LETTER_MAP[ch] ?? ch)
    .join(" ");
}

const SKIP_ACRONYM_EXPANSION = new Set([
  "HTTP",
  "HTTPS",
  "HTML",
  "CSS",
  "GDP",
  "GNP",
  "TNT",
  "MC",
  "TV",
  "CD",
  "DVD",
  "PDF",
  "PHP",
  "SQL",
  "FPS",
  "GPS",
  "VIP",
  "WC",
  "PM",
  "AM",
  "VS",
  "XX",
  "XXX",
  "XV",
  "XC",
  "LX",
  "LV",
  "CL",
  "MD",
  "DC",
]);

// Table-driven Vietnamese abbreviation expansion (uppercase-only, Unicode-boundary safe).
// Runs BEFORE the generic consonant-acronym spelling fallback so "CLB" is read "Câu lạc bộ", never "Xê Lờ Bê".
const VI_ABBREVIATION_TABLE: ReadonlyArray<readonly [string, string]> = [
  ["CLB", "Câu lạc bộ"],
  ["HLV", "Huấn luyện viên"],
  ["VĐV", "Vận động viên"],
  ["LHQ", "Liên Hợp Quốc"],
  ["ĐBQH", "Đại biểu Quốc hội"],
  ["QH", "Quốc hội"],
  ["NXB", "Nhà xuất bản"],
  ["THPTQG", "Trung học phổ thông Quốc gia"],
  ["TNHH", "Trách nhiệm hữu hạn"],
  ["CSGT", "Cảnh sát giao thông"],
  ["PCCC", "Phòng cháy chữa cháy"],
  ["BHYT", "Bảo hiểm y tế"],
  ["BHXH", "Bảo hiểm xã hội"],
  ["HĐND", "Hội đồng nhân dân"],
  ["HĐQT", "Hội đồng quản trị"],
  ["TTXVN", "Thông tấn xã Việt Nam"],
  ["ĐBSCL", "Đồng bằng sông Cửu Long"],
  ["ĐBSH", "Đồng bằng sông Hồng"],
  ["CHXHCN", "Cộng hòa xã hội chủ nghĩa"],
  ["XHCN", "Xã hội chủ nghĩa"],
  ["ĐCSVN", "Đảng Cộng sản Việt Nam"],
  ["ĐTNCSHCM", "Đoàn Thanh niên Cộng sản Hồ Chí Minh"],
  ["NSND", "Nghệ sĩ nhân dân"],
  ["NSƯT", "Nghệ sĩ ưu tú"],
  ["PGS", "Phó giáo sư"],
  ["BCH", "Ban chấp hành"],
  ["BGH", "Ban giám hiệu"],
  ["BTC", "Ban tổ chức"],
  ["BGK", "Ban giám khảo"],
  ["KCN", "Khu công nghiệp"],
  ["KTX", "Ký túc xá"],
  ["NHNN", "Ngân hàng Nhà nước"],
  ["TGĐ", "Tổng giám đốc"],
  ["PGĐ", "Phó giám đốc"],
  ["GĐ", "Giám đốc"],
  ["ĐHQGHN", "Đại học Quốc gia Hà Nội"],
  ["TW", "Trung ương"],
  ["SV", "Sinh viên"],
  ["HS", "Học sinh"],
  ["GV", "Giáo viên"],
  ["DN", "Doanh nghiệp"],
];

function expandVietnameseAbbreviations(input: string): string {
  let t = input;
  t = t.replace(/(?<![\p{L}\p{N}])GD\s*&\s*ĐT(?![\p{L}\p{N}])/gu, "Giáo dục và Đào tạo");
  t = t.replace(/(?<![\p{L}\p{N}])GS\.?(?=\s+\p{Lu}\p{Ll}+)/gu, "Giáo sư");
  t = t.replace(/(?<![\p{L}\p{N}])ThS\.?(?=\s+\p{Lu}\p{Ll}+)/gu, "Thạc sĩ");
  for (const [abbr, full] of VI_ABBREVIATION_TABLE) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${abbr}(?![\\p{L}\\p{N}])`, "gu"), full);
  }
  return t;
}

function twoDigitToVietnameseTts(n: number): string {
  if (!Number.isFinite(n) || n < 10 || n > 99) return String(n);
  const ones = ["", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
  const tens = Math.floor(n / 10);
  const rem = n % 10;
  if (tens === 1) {
    if (rem === 0) return "mười";
    if (rem === 5) return "mười lăm";
    return `mười ${ones[rem]}`;
  }
  const tensWord = `${ones[tens]} mươi`;
  if (rem === 0) return tensWord;
  if (rem === 1) return `${tensWord} mốt`;
  if (rem === 4) return `${tensWord} tư`;
  if (rem === 5) return `${tensWord} lăm`;
  return `${tensWord} ${ones[rem]}`;
}

export function normalizeVietnameseTTS(rawText: string): string {
  if (!rawText) return "";
  let t = rawText;
  // Remove markdown formatting
  t = t.replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1");
  // Remove parenthetical stage cues or points: (10 điểm), (5 chữ cái), (30 giây), etc.
  t = t.replace(/\(\s*\d+\s*(điểm|chữ cái|ký tự|giây)\s*\)/gi, "");
  t = expandVietnameseAbbreviations(t);
  // Expand TP.HCM / TPHCM / TpHCM before generic TP.
  t = t.replace(/(?<![\p{L}\p{N}])TP\.?\s*HCM(?![\p{L}\p{N}])/giu, "Thành phố Hồ Chí Minh");
  t = t.replace(/(?<![\p{L}\p{N}])TP\.\s*/giu, "Thành phố ");
  // Protect "TS." used as initials (e.g. "TS.A", standalone "TS.") vs academic title ("TS. Ngô Bảo Châu")
  t = t.replace(
    /(?<![\p{L}\p{N}])TS\.([A-ZĂÂĐÊÔƠƯ])(?![\p{L}\p{N}])/gu,
    (_, ch: string) => `Tê Ét ${spellVietnameseLetters(ch)}`
  );
  t = t.replace(/(?<![\p{L}\p{N}])TS\.(?!\s*\p{Lu}\p{Ll}+)(?![\p{L}\p{N}])/gu, "Tê Ét");
  t = t.replace(/(?<![\p{L}\p{N}])TS\.(?=\s+\p{Lu}\p{Ll}+)/gu, "Tiến sĩ");
  // Expand dotted uppercase initials (e.g. N.V.A, H.A, T.S, Đ.T.M, L.H.P, T.S.A)
  t = t.replace(
    /(?<![\p{L}\p{N}])(\p{Lu}(?:\.\p{Lu})+)(?![\p{L}\p{N}])/gu,
    (_, seq: string) => spellVietnameseLetters(seq.replace(/\./g, ""))
  );
  // Expand common broadcast, school & station abbreviations using Unicode boundaries
  t = t.replace(/(?<![\p{L}\p{N}])VTV3(?![\p{L}\p{N}])/giu, "Vê Tê Vê Ba");
  t = t.replace(/(?<![\p{L}\p{N}])VTV(?![\p{L}\p{N}])/giu, "Vê Tê Vê");
  t = t.replace(/(?<![\p{L}\p{N}])VCNV(?![\p{L}\p{N}])/giu, "Vượt chướng ngại vật");
  t = t.replace(/(?<![\p{L}\p{N}])CNV(?![\p{L}\p{N}])/giu, "Chướng ngại vật");
  t = t.replace(/(?<![\p{L}\p{N}])THPT(?![\p{L}\p{N}])/giu, "Trung học phổ thông");
  t = t.replace(/(?<![\p{L}\p{N}])THCS(?![\p{L}\p{N}])/giu, "Trung học cơ sở");
  t = t.replace(/(?<![\p{L}\p{N}])PTNK(?![\p{L}\p{N}])/giu, "Phổ thông Năng khiếu");
  t = t.replace(/(?<![\p{L}\p{N}])KHTN(?![\p{L}\p{N}])/giu, "Khoa học Tự nhiên");
  t = t.replace(/(?<![\p{L}\p{N}])KHXH(?![\p{L}\p{N}])/giu, "Khoa học Xã hội");
  t = t.replace(/(?<![\p{L}\p{N}])XHNV(?![\p{L}\p{N}])/giu, "Xã hội Nhân văn");
  t = t.replace(/(?<![\p{L}\p{N}])BKHN(?![\p{L}\p{N}])/giu, "Bách khoa Hà Nội");
  t = t.replace(/(?<![\p{L}\p{N}])CNTT(?![\p{L}\p{N}])/giu, "Công nghệ thông tin");
  t = t.replace(/(?<![\p{L}\p{N}])UBND(?![\p{L}\p{N}])/giu, "Ủy ban nhân dân");
  t = t.replace(/(?<![\p{L}\p{N}])ĐHQG(?![\p{L}\p{N}])/gu, "Đại học Quốc gia");
  t = t.replace(/(?<![\p{L}\p{N}])ĐHBK(?![\p{L}\p{N}])/gu, "Đại học Bách khoa");
  t = t.replace(/(?<![\p{L}\p{N}])ĐHSP(?![\p{L}\p{N}])/gu, "Đại học Sư phạm");
  t = t.replace(/(?<![\p{L}\p{N}])ĐH(?![\p{L}\p{N}])/gu, "Đại học");
  t = t.replace(/(?<![\p{L}\p{N}])CĐ(?![\p{L}\p{N}])/gu, "Cao đẳng");
  t = t.replace(/(?<![\p{L}\p{N}])ĐTV(?![\p{L}\p{N}])/gu, "Đê Tê Vê");
  t = t.replace(/(?<![\p{L}\p{N}])NBTV(?![\p{L}\p{N}])/gu, "En-nờ Bê Tê Vê");
  t = t.replace(/(?<![\p{L}\p{N}])QRT(?![\p{L}\p{N}])/gu, "Quy E-rờ Tê");
  t = t.replace(/(?<![\p{L}\p{N}])VN(?![\p{L}\p{N}])/giu, "Việt Nam");
  // Generic fallback for remaining 2-5 char uppercase consonant-only acronyms (LHP, NTMK, HTV, THVL, BTV, PTV, HBC, TS...)
  t = t.replace(
    /(?<![\p{L}\p{N}])([BCDĐFGHJKLMNPQRSTVWXZ]{2,5})(?![\p{L}\p{N}])/gu,
    (tok: string) => {
      if (SKIP_ACRONYM_EXPANSION.has(tok) || /^([A-ZĐ])\1+$/.test(tok)) return tok;
      return spellVietnameseLetters(tok);
    }
  );
  t = t.replace(/(?<![\p{L}\p{N}])O20(?![\p{L}\p{N}])/giu, "Ô hai mươi");
  t = t.replace(/(?<![\p{L}\p{N}])O21(?![\p{L}\p{N}])/giu, "Ô hai mốt");
  t = t.replace(/(?<![\p{L}\p{N}])O22(?![\p{L}\p{N}])/giu, "Ô hai hai");
  t = t.replace(/(?<![\p{L}\p{N}])O23(?![\p{L}\p{N}])/giu, "Ô hai ba");
  t = t.replace(/(?<![\p{L}\p{N}])O24(?![\p{L}\p{N}])/giu, "Ô hai bốn");
  t = t.replace(/(?<![\p{L}\p{N}])O25(?![\p{L}\p{N}])/giu, "Ô hai lăm");
  t = t.replace(/(?<![\p{L}\p{N}])O26(?![\p{L}\p{N}])/giu, "Ô hai sáu");
  t = t.replace(/(?<![\p{L}\p{N}])O27(?![\p{L}\p{N}])/giu, "Ô hai bảy");
  t = t.replace(/(?<![\p{L}\p{N}])km\/h(?![\p{L}\p{N}])/giu, "ki lô mét một giờ");
  t = t.replace(/(?<![\p{L}\p{N}])m\/s(?![\p{L}\p{N}])/giu, "mét một giây");
  t = t.replace(/(?<![\p{L}\p{N}])cm\/s(?![\p{L}\p{N}])/giu, "xen ti mét một giây");
  t = t.replace(/(?<![\p{L}\p{N}])mm\/s(?![\p{L}\p{N}])/giu, "mi li mét một giây");
  t = t.replace(/(?<![\p{L}\p{N}])rad\/s(?![\p{L}\p{N}])/giu, "ra đi an một giây");
  t = t.replace(/(?<![\p{L}\p{N}])kg\/m3(?![\p{L}\p{N}])/giu, "ki lô gam trên mét khối");
  t = t.replace(/(?<![\p{L}\p{N}])g\/cm3(?![\p{L}\p{N}])/giu, "gam trên xen ti mét khối");
  t = t.replace(/(?<![\p{L}\p{N}])kWh(?![\p{L}\p{N}])/giu, "ki lô oát giờ");
  t = t.replace(/(?<![\p{L}\p{N}])kW(?![\p{L}\p{N}])/giu, "ki lô oát");
  t = t.replace(/(?<![\p{L}\p{N}])ha(?![\p{L}\p{N}])/giu, "héc ta");
  // Chemical formulas & Acronyms
  t = t.replace(/(?<![\p{L}\p{N}])CO2(?![\p{L}\p{N}])/giu, "Cac-bo-nic");
  t = t.replace(/(?<![\p{L}\p{N}])H2O(?![\p{L}\p{N}])/giu, "Nước");
  t = t.replace(/(?<![\p{L}\p{N}])UNESCO(?![\p{L}\p{N}])/giu, "U-nét-xcô");
  t = t.replace(/(?<![\p{L}\p{N}])ASEAN(?![\p{L}\p{N}])/giu, "A-xê-an");
  t = t.replace(/(?<![\p{L}\p{N}])WHO(?![\p{L}\p{N}])/giu, "Vê-kép-hát-ô");
  t = t.replace(/(?<![\p{L}\p{N}])DNA(?![\p{L}\p{N}])/giu, "A-đê-en");
  t = t.replace(/(?<![\p{L}\p{N}])RNA(?![\p{L}\p{N}])/giu, "A-e-ren");
  // Roman numerals for centuries
  t = t.replace(/(?<![\p{L}\p{N}])thế\s*kỷ\s*XXI(?![\p{L}\p{N}])/giu, "thế kỷ hai mươi mốt");
  t = t.replace(/(?<![\p{L}\p{N}])thế\s*kỷ\s*XX(?![\p{L}\p{N}])/giu, "thế kỷ hai mươi");
  t = t.replace(/(?<![\p{L}\p{N}])thế\s*kỷ\s*XIX(?![\p{L}\p{N}])/giu, "thế kỷ mười chín");
  t = t.replace(/(?<![\p{L}\p{N}])thế\s*kỷ\s*XVIII(?![\p{L}\p{N}])/giu, "thế kỷ mười tám");
  // Convert standalone fractions (e.g. 1/2) while protecting dd/mm/yyyy dates (e.g. 2/9/1945)
  t = t.replace(
    /(?<![\p{L}\p{N}])(\d+\/\d+\/\d+)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(\d+)\/(\d+)(?![\p{L}\p{N}])/gu,
    (full, dateStr, num, den) => {
      if (dateStr) return dateStr;
      return `${num} phần ${den}`;
    }
  );
  // Convert hyphen-separated point packages (e.g. "20 - 30 - 20" or "20-30-20")
  // so Google TTS never spells them digit-by-digit ("hai không, ba không").
  t = t.replace(
    /\b(\d{2})\s*[-–]\s*(\d{2})(?:\s*[-–]\s*(\d{2}))?(?:\s*[-–]\s*(\d{2}))?\b/g,
    (_m, a, b, c, d) =>
      [a, b, c, d]
        .filter(Boolean)
        .map((x) => twoDigitToVietnameseTts(Number(x)))
        .join(", ")
  );
  t = t.replace(/(?:°\s*C|°C|(?<![\p{L}\p{N}])độ\s+C(?![\p{L}\p{N}]))/giu, "độ xê");
  // Expand "v.v." / "v.v..." ("et cetera") to spoken "vân vân"
  t = t.replace(/(?<![\p{L}\p{N}])v\.v(?:\.{1,4}|…+)?(?![\p{L}\p{N}])/giu, "vân vân");
  // Convert standalone uppercase 'G' (e.g. "điểm G", "chữ G") to "Giê" while preserving lowercase 'g' units ("10 g")
  t = t.replace(/(?<![\p{L}\p{N}])G(?![\p{L}\p{N}])/gu, "Giê");
  t = t.replace(/%/g, " phần trăm");
  return t.replace(/\s+/g, " ").trim();
}

const DANGLING_TRAILING_WORDS = new Set([
  "và",
  "của",
  "là",
  "tại",
  "ở",
  "trong",
  "vào",
  "cho",
  "với",
  "các",
  "những",
  "một",
  "bằng",
  "đến",
  "từ",
  "do",
  "vì",
  "để",
  "khi",
  "nhằm",
  "gồm",
  "nơi",
  "mà",
  "hay",
  "hoặc",
]);

const BOUNDARY_CONJUNCTIONS = new Set([
  "mà",
  "vì",
  "do",
  "để",
  "khi",
  "nhằm",
  "với",
  "gồm",
  "nơi",
  "bởi",
  "sau",
]);

/**
 * Full Answer Normalization for Khởi Động:
 * - Preserves full multi-clause meaning (> 8 words, commas, semicolons, meaningful parentheticals)
 * - Strips markdown, leading "Đáp án:" / "Kết quả:" labels, and score/letter-count tags like "(10 điểm)"
 * - Converts meaningful parentheticals `(text)` into comma-joined phrases so TTS reads the complete essence
 */
const ORDERING_LETTER_VI: Record<string, string> = {
  A: "A",
  B: "Bê",
  C: "Xê",
  D: "Đê",
  E: "E",
  F: "Ép",
  G: "Giê",
};

const ORDERING_DIGIT_VI: Record<string, string> = {
  "1": "Một",
  "2": "Hai",
  "3": "Ba",
  "4": "Bốn",
  "5": "Năm",
  "6": "Sáu",
};

/**
 * Formats ordering/sequencing answers for clear Vietnamese broadcast pronunciation:
 * - "ABCD" / "B-D-A-C" / "C, A, D, B" -> "A, Bê, Xê, Đê" / "Bê, Đê, A, Xê"
 * - "1234" / "1-3-2-4" / "3 1 4 2" -> "Một, Hai, Ba, Bốn" / "Một, Ba, Hai, Bốn"
 * Preserves regular numbers & years (e.g. "1975", "2026", "42", "1000") untouched.
 */
export function formatOrderingSequenceForSpeech(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  // Match letter ordering: 3-6 tokens of A-F separated by optional space/hyphen/comma/arrow
  const letterTokens = s.replace(/[,\-–—>→\s]+/g, "").toUpperCase();
  if (
    /^[A-F]{3,6}$/.test(letterTokens) &&
    /^[A-Fa-f,\-–—>→\s]+$/.test(s) &&
    new Set(letterTokens.split("")).size === letterTokens.length
  ) {
    return letterTokens
      .split("")
      .map((ch) => ORDERING_LETTER_VI[ch] ?? ch)
      .join(", ");
  }

  // Match digit ordering: 3-6 DISTINCT digits strictly in 1..6 (never years like 1975/2026 or 1000)
  const digitTokens = s.replace(/[,\-–—>→\s]+/g, "");
  if (
    /^[1-6]{3,6}$/.test(digitTokens) &&
    /^[1-6,\-–—>→\s]+$/.test(s) &&
    new Set(digitTokens.split("")).size === digitTokens.length
  ) {
    return digitTokens
      .split("")
      .map((d) => ORDERING_DIGIT_VI[d] ?? d)
      .join(", ");
  }

  return null;
}

export function formatFullOlympiaAnswer(rawAnswer: string): string {
  if (!rawAnswer) return "";
  let a = rawAnswer.trim();

  a = a.replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1").trim();
  a = a.replace(/^(đáp án|kết quả|từ khóa|câu trả lời)(\s+(đúng\s+)?là)?\s*[:=]?\s*/i, "").trim();
  a = a.replace(/\(\s*\d+\s*(điểm|chữ cái|ký tự|giây)\s*\)/gi, "").trim();

  const orderingSpoken = formatOrderingSequenceForSpeech(a);
  if (orderingSpoken) return orderingSpoken;

  // Preserve explanatory/meaningful parentheticals cleanly as spoken comma clauses,
  // skipping parenthetical aliases whose normalized speech repeats the immediately preceding phrase (e.g. "Nước (H2O)")
  a = a.replace(/\s*\(([^()]+)\)\s*/g, (_match, inner: string, offset: number, fullStr: string) => {
    const innerText = String(inner || "").trim();
    if (!innerText) return " ";
    const normInner = normalizeVietnameseTTS(innerText).toLowerCase();
    const before = String(fullStr).slice(0, offset).trim();
    const normBefore = normalizeVietnameseTTS(before).toLowerCase();
    if (normInner && normBefore.endsWith(normInner)) {
      return " ";
    }
    return `, ${innerText} `;
  });
  a = a.replace(/\s+/g, " ").replace(/,\s*,+/g, ",").replace(/^,\s*|[,;:\-–—]+$/g, "").trim();

  return normalizeVietnameseTTS(a);
}

/**
 * Summarize raw database answer for concise spoken vocalization:
 * - Strips answer prefixes ("Đáp án:", "Kết quả:")
 * - Strips letter/point count annotations and clarifying parentheticals
 * - Takes first alternative from ";" or "/" lists (preserving units, fractions, and dd/mm/yyyy dates)
 * - Truncates excessively verbose answers (>8 words) cleanly at phrase boundaries
 * - Runs Vietnamese broadcast normalization at the end
 */
export function summarizeOlympiaAnswer(rawAnswer: string): string {
  if (!rawAnswer) return "";
  let a = rawAnswer.trim();

  // Strip markdown before structural parsing
  a = a.replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1").trim();

  // Strip prefixes like "Đáp án:", "Đáp án là:", "Kết quả là:", "Từ khóa là:", etc.
  a = a.replace(/^(đáp án|kết quả|từ khóa|câu trả lời)(\s+(đúng\s+)?là)?\s*[:=]?\s*/i, "").trim();

  // Strip parenthetical count annotations: (10 điểm), (7 chữ cái), etc.
  a = a.replace(/\(\s*\d+\s*(điểm|chữ cái|ký tự|giây)\s*\)/gi, "").trim();

  const orderingSpoken = formatOrderingSequenceForSpeech(a);
  if (orderingSpoken) return orderingSpoken;

  // Iteratively strip parenthetical clarifications while keeping primary answer if substantive
  let prev = "";
  while (a !== prev) {
    prev = a;
    const stripped = a.replace(/\s*\([^()]*\)/g, "").trim();
    if (stripped.length >= 2) {
      a = stripped;
    } else {
      const inner = a.match(/^\(([^()]+)\)$/);
      if (inner) a = inner[1].trim();
      break;
    }
  }

  // Split semicolon or pipe alternatives first
  if (a.includes(";")) {
    a = a.split(";")[0].trim();
  }
  if (a.includes(" | ")) {
    a = a.split(" | ")[0].trim();
  }

  // Handle slash alternatives: take first alternative while protecting units, fractions, and dd/mm/yyyy dates
  if (a.includes("/")) {
    const isDate = /^\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*$/.test(a);
    const isUnitOrFraction = /^\s*(\d+\/\d+|[a-zA-Z]+\/[a-zA-Z0-9]+)\s*$/.test(a);
    if (!isDate && !isUnitOrFraction) {
      const slashParts = a.split(/\s+\/\s+/);
      if (slashParts.length > 1) {
        a = slashParts[0].trim();
      } else {
        const match = a.match(/^(.*?)\s*\/\s*(.*)$/);
        if (match) {
          const before = match[1].trim();
          const after = match[2].trim();
          const isSlashUnit =
            /(?:km|m|cm|mm|rad|kg|g)\s*$/i.test(before) &&
            /^\s*(?:h|s|m3|cm3|kg)/i.test(after);
          const isFractionOrDate =
            /\d+\s*$/.test(before) && /^\s*\d+(?:\/\d+)?/.test(after);
          if (!isSlashUnit && !isFractionOrDate && before.length >= 1) {
            a = before;
          }
        }
      }
    }
  }

  // Clean dangling separators
  a = a.replace(/[,;:\-–—]+$/, "").trim();

  // Truncate overly long explanatory sentences (> 8 words) at natural phrase boundaries
  const words = a.split(/\s+/).filter(Boolean);
  if (words.length > 8) {
    const clauseMatch = a.match(/^([^,;:]+)[,;:]/);
    let chosen: string | null = null;
    if (clauseMatch) {
      const clauseWords = clauseMatch[1].trim().split(/\s+/).filter(Boolean);
      if (clauseWords.length >= 2 && clauseWords.length <= 8) {
        chosen = clauseMatch[1].trim();
      }
    }

    if (!chosen) {
      const dashMatch = a.match(/^(.*?)\s+[–—-]\s+/);
      if (dashMatch) {
        const dashWords = dashMatch[1].trim().split(/\s+/).filter(Boolean);
        if (dashWords.length >= 2 && dashWords.length <= 8) {
          chosen = dashMatch[1].trim();
        }
      }
    }

    if (!chosen) {
      for (let i = 3; i <= 8 && i < words.length; i++) {
        const lower = words[i].toLowerCase().replace(/[.,;:!?]+$/, "");
        if (BOUNDARY_CONJUNCTIONS.has(lower)) {
          chosen = words.slice(0, i).join(" ");
          break;
        }
      }
    }

    if (!chosen) {
      const sliced = words.slice(0, 8);
      while (
        sliced.length > 2 &&
        DANGLING_TRAILING_WORDS.has(sliced[sliced.length - 1].toLowerCase().replace(/[.,;:!?]+$/, ""))
      ) {
        sliced.pop();
      }
      chosen = sliced.join(" ");
    }

    a = chosen.replace(/[,;:\-–—]+$/, "").trim();
  }

  return normalizeVietnameseTTS(a);
}

// ============================================================================
// 2. Speed Separation, Base Rate & English / Mixed-Language Detection
// ============================================================================

let ttsBaseRate = TTS_BASE_RATE_DEFAULT;

if (typeof window !== "undefined") {
  try {
    const rawRate = window.localStorage?.getItem("olympia_tts_base_rate");
    if (rawRate != null) {
      const parsed = Number(rawRate);
      if (Number.isFinite(parsed)) {
        ttsBaseRate = clamp(parsed, TTS_BASE_RATE_MIN, TTS_BASE_RATE_MAX);
      }
    }
  } catch {}
}

export function getTtsBaseRate(): number {
  return ttsBaseRate;
}

export function setTtsBaseRate(rate: number): number {
  const safe = Number.isFinite(rate)
    ? +clamp(rate, TTS_BASE_RATE_MIN, TTS_BASE_RATE_MAX).toFixed(2)
    : TTS_BASE_RATE_DEFAULT;
  ttsBaseRate = safe;
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem("olympia_tts_base_rate", String(safe));
    } catch {}
  }
  return ttsBaseRate;
}

export function getTtsSpeedCategory(segment?: TTSSegment): TtsSpeedCategory {
  if (!segment || segment === "question") return "question";
  return "narration";
}

function getNarrationBaseTempo(segment?: TTSSegment): number {
  switch (segment) {
    case "buzzer":
    case "hype_filler":
    case "steal_callout":
      return 1.3;
    case "score_summary":
    case "post_match_summary":
      return 1.28;
    case "intro_greeting":
    case "lobby_greeting":
    case "opening_duo":
    case "contestant_intro":
    case "breather":
    case "ready_check":
    case "round_transition":
    case "final_awards":
    case "closing_farewell":
      return 1.28;
    default:
      return 1.28;
  }
}

/**
 * Season-aware reading rate calculation with question vs narration speed separation:
 * - Question speed:
 *     * O20-O21: Ultra-rapid 60s tempo (1.60x)
 *     * O13-O19 & O22: Fast 60s tempo (1.40x)
 *     * O23-O27: Snappy broadcast tempo (1.18x default; KD 1.24x, VCNV/TT 1.18x, VD 1.14x)
 *     * >25 words: 1.12x boost (capped at 1.85 before baseRate scaling)
 * - Narration speed:
 *     * Crisp natural broadcast cadence (~1.16-1.20x), unaffected by rapid Khởi Động sprint rate
 * - Scaled by Host `baseRate` (0.75..1.5), clamped to [0.5, 2.0]
 */
export function getSeasonReadingRate(
  season?: string,
  wordCount: number = 0,
  segmentOrOptions?:
    | TTSSegment
    | { segment?: TTSSegment; baseRate?: number; speedCategory?: TtsSpeedCategory; round?: string }
): number {
  const segment =
    typeof segmentOrOptions === "string"
      ? segmentOrOptions
      : segmentOrOptions?.segment;
  const explicitCategory =
    typeof segmentOrOptions === "object" && segmentOrOptions !== null
      ? segmentOrOptions.speedCategory
      : undefined;
  const optBaseRate =
    typeof segmentOrOptions === "object" && segmentOrOptions !== null
      ? segmentOrOptions.baseRate
      : undefined;
  const round =
    typeof segmentOrOptions === "object" && segmentOrOptions !== null
      ? segmentOrOptions.round
      : undefined;

  const category = explicitCategory ?? getTtsSpeedCategory(segment);
  const effectiveBaseRate = clamp(
    optBaseRate ?? ttsBaseRate,
    TTS_BASE_RATE_MIN,
    TTS_BASE_RATE_MAX
  );

  let tempo: number;
  if (category === "question") {
    const s = (season || "O26").toUpperCase();
    const isVeryFastSeason =
      /^O?2[01](?:\b|-|$)/.test(s) || s.includes("O20") || s.includes("O21") || s === "20" || s === "21";
    const isO22Season = /^O?22(?:\b|-|$)/.test(s) || s.includes("O22") || s === "22";
    const isO13ToO19Season =
      /^O?1[3-9](?:\b|-|$)/.test(s) ||
      ["O13", "O14", "O15", "O16", "O17", "O18", "O19"].some((tag) => s.includes(tag));

    if (round === "khoiDong") {
      if (segment === "result" && (isVeryFastSeason || isO13ToO19Season || isO22Season)) {
        tempo = isVeryFastSeason ? 1.65 : 1.55;
      } else {
        tempo = isVeryFastSeason
          ? 1.6
          : isO13ToO19Season || isO22Season
          ? 1.4
          : 1.24;
      }
    } else if (round === "vcnv" || round === "tangToc") {
      tempo = 1.18;
    } else if (round === "veDich") {
      tempo = 1.14;
    } else {
      tempo = isVeryFastSeason ? 1.6 : isO13ToO19Season || isO22Season ? 1.4 : 1.18;
    }
    if (wordCount > 25) {
      tempo = Math.min(1.85, tempo * 1.12);
    }
  } else {
    tempo = getNarrationBaseTempo(segment);
  }

  return +clamp(tempo * effectiveBaseRate, 0.5, 2.0).toFixed(2);
}

const VI_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const PROTECTED_VI_TOKENS = new Set([
  "vtv",
  "vtv3",
  "tp",
  "thpt",
  "thcs",
  "vn",
  "cnv",
  "vcnv",
  "gdp",
  "gnp",
  "wto",
  "unesco",
  "asean",
  "who",
  "dna",
  "rna",
  "atp",
  "co2",
  "h2o",
  "ch4",
  "so2",
  "http",
  "https",
  "html",
  "css",
  "cpu",
  "ram",
  "url",
  "usb",
  "ai",
  "it",
  "tv",
  "mc",
  "o20",
  "o21",
  "o22",
  "o23",
  "o24",
  "o25",
  "o26",
  "o27",
  "km",
  "cm",
  "mm",
  "kg",
  "mg",
  "hz",
  "khz",
  "mhz",
  "ghz",
  "kw",
  "mw",
  "kwh",
  "mol",
  "cal",
  "kcal",
  "rad",
  "ptnk",
  "khtn",
  "khxh",
  "xhnv",
  "bkhn",
  "cntt",
  "ubnd",
  "tphcm",
  "đtv",
  "dtv",
  "nbtv",
  "qrt",
  "đh",
  "dh",
  "cđ",
  "cd",
  "đhqg",
  "đhbk",
  "đhsp",
  "ts",
  "hbc",
  "lhp",
  "ntmk",
  "htv",
  "thvl",
  "btv",
  "ptv",
  "sandbox",
  "quizorra",
  "olympia",
  "classic",
  "studio",
  "online",
  "offline",
  "server",
  "client",
  "speed",
  "bonus",
  "avatar",
  "camera",
  "buzzer",
  "countdown",
  "bot",
  "test",
  "tour",
  "vip",
  "pro",
  "max",
  "mini",
  "live",
  "stream",
  "show",
  "game",
  "quiz",
]);

const STRONG_ENGLISH_WORDS = new Set([
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "what",
  "which",
  "who",
  "whom",
  "whose",
  "where",
  "when",
  "why",
  "how",
  "does",
  "did",
  "can",
  "could",
  "will",
  "would",
  "shall",
  "should",
  "may",
  "might",
  "must",
  "have",
  "has",
  "had",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "from",
  "by",
  "about",
  "into",
  "through",
  "during",
  "between",
  "among",
  "under",
  "over",
  "above",
  "below",
  "and",
  "or",
  "but",
  "nor",
  "if",
  "than",
  "that",
  "this",
  "these",
  "those",
  "there",
  "their",
  "they",
  "them",
  "we",
  "you",
  "your",
  "he",
  "she",
  "it",
  "its",
  "our",
  "as",
  "not",
  "only",
  "called",
  "known",
  "largest",
  "smallest",
  "longest",
  "highest",
  "capital",
  "country",
  "planet",
  "element",
  "century",
  "equation",
  "formula",
  "speed",
  "velocity",
  "energy",
  "photosynthesis",
  "algorithm",
  "democracy",
  "revolution",
  "temperature",
  "gravity",
  "molecule",
  "oxygen",
  "hydrogen",
  "nitrogen",
  "carbon",
  "continent",
  "ocean",
  "mountain",
  "river",
  "author",
  "novel",
  "symphony",
  "scientist",
  "discovered",
  "invented",
  "english",
  "science",
  "history",
  "biology",
  "chemistry",
  "physics",
  "mathematics",
  "solar",
  "system",
  "earth",
  "world",
  "water",
  "light",
  "cells",
  "cell",
  "plant",
  "plants",
  "animal",
  "animals",
  "human",
  "body",
  "blood",
  "heart",
  "brain",
  "first",
  "second",
  "third",
  "many",
  "much",
  "most",
  "more",
  "name",
  "following",
  "between",
]);

const ENGLISH_ONLY_MORPH_RE =
  /(?:tion|sion|ment|ness|ance|ence|able|ible|ious|eous|ight|ough|augh|logy|graphy|metry|sis|ism|ist|ity|ize|ise|[jwzf]|^wh|^sh|^sc|^sk|^sl|^sm|^sn|^sp|^st|^sw|^bl|^cl|^fl|^gl|^pl|^br|^cr|^dr|^fr|^gr|^pr|^wr|^kn|ck$)$/i;

const DOTTED_INITIAL_RE =
  /^(?:\p{Lu}\.)+\p{Lu}\.?$|^(?:TS|T\.S)\.(?:\p{Lu}\.?)?$/u;
const VI_CONSONANT_ACRONYM_RE = /^[BCDĐFGHJKLMNPQRSTVWXZ]{2,6}$/u;

function isStrongEnglishToken(rawToken: string): boolean {
  const dotPreserved = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "");
  if (DOTTED_INITIAL_RE.test(dotPreserved)) return false;
  const clean = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (!clean || !/[a-zA-Z]/.test(clean)) return false;
  if (VI_DIACRITIC_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (PROTECTED_VI_TOKENS.has(lower)) return false;
  if (!STRONG_ENGLISH_WORDS.has(lower) && VI_CONSONANT_ACRONYM_RE.test(clean)) return false;
  if (/^(?:km\/h|m\/s|cm\/s|mm\/s|rad\/s|kg\/m3|g\/cm3)$/i.test(clean)) return false;
  if (/^\d+$/.test(clean)) return false;
  if (STRONG_ENGLISH_WORDS.has(lower)) return true;
  // Never misclassify single TitleCase proper names/brands (e.g. Newton, Faraday, Sandbox, Tracking) inside VI sentences as English triggers
  if (/^[A-Z]/.test(clean) && !STRONG_ENGLISH_WORDS.has(lower)) return false;
  if (clean.length >= 5 && ENGLISH_ONLY_MORPH_RE.test(clean)) return true;
  return false;
}

function isNeutralEnglishCandidate(rawToken: string): boolean {
  const dotPreserved = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "");
  if (DOTTED_INITIAL_RE.test(dotPreserved)) return false;
  const clean = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (!clean) return false;
  if (VI_DIACRITIC_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (PROTECTED_VI_TOKENS.has(lower)) return false;
  if (!STRONG_ENGLISH_WORDS.has(lower) && VI_CONSONANT_ACRONYM_RE.test(clean)) return false;
  if (/^\d+(?:[.,:/-]\d+)*%?$/.test(clean)) return true;
  return /^[a-zA-Z0-9''-]+$/.test(clean);
}

/**
 * Detects whether an utterance as a whole is English ("en") or Vietnamese ("vi").
 * Protects Vietnamese abbreviations/acronyms (VTV3, TP., km/h, GDP, 1945) and unaccented Vietnamese names.
 */
export function detectTextLanguage(text: string): TtsLang {
  const raw = (text || "").trim();
  if (!raw) return "vi";
  if (VI_DIACRITIC_RE.test(raw)) {
    // Check if predominantly English with only minor accented name/borrow, or predominantly Vietnamese
    const tokens = raw.split(/\s+/).filter(Boolean);
    const viTokens = tokens.filter((t) => VI_DIACRITIC_RE.test(t)).length;
    const enTokens = tokens.filter((t) => isStrongEnglishToken(t)).length;
    if (viTokens === 0 && enTokens >= 2) return "en";
    if (enTokens >= 4 && enTokens >= viTokens * 3) return "en";
    return "vi";
  }

  // No Vietnamese diacritics
  const words = raw.split(/\s+/).filter((w) => /[a-zA-Z]/.test(w));
  if (words.length === 0) return "vi";

  let strongEn = 0;
  let englishStopCount = 0;
  for (const w of words) {
    const clean = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
    if (!clean || PROTECTED_VI_TOKENS.has(clean)) continue;
    if (STRONG_ENGLISH_WORDS.has(clean)) {
      strongEn++;
      englishStopCount++;
    } else if (isStrongEnglishToken(w)) {
      strongEn++;
    }
  }

  if (words.length === 1) {
    const singleDotPreserved = words[0].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "");
    if (DOTTED_INITIAL_RE.test(singleDotPreserved)) return "vi";
    const singleClean = words[0].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (PROTECTED_VI_TOKENS.has(singleClean.toLowerCase())) return "vi";
    if (/^[A-Z0-9]{2,6}$/.test(singleClean) || VI_CONSONANT_ACRONYM_RE.test(singleClean)) return "vi";
    if (singleClean.length >= 6 && isStrongEnglishToken(singleClean)) return "en";
    return "vi";
  }

  if (englishStopCount >= 1 && strongEn >= 2) return "en";
  if (strongEn >= 2) return "en";
  return "vi";
}

/**
 * Splits mixed Vietnamese + English sentences into contiguous language segments
 * so each segment is spoken with the appropriate neural/WebSpeech voice.
 */
export function segmentMixedLanguageText(text: string): LanguageSpeechSegment[] {
  const raw = (text || "").trim();
  if (!raw) return [];

  if (!VI_DIACRITIC_RE.test(raw)) {
    return [{ text: raw, lang: detectTextLanguage(raw) }];
  }

  const tokens = raw.split(/(\s+)/);
  // Extract word-only indices for contextual run detection
  const wordIndices: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] && !/^\s+$/.test(tokens[i])) {
      wordIndices.push(i);
    }
  }

  if (wordIndices.length === 0) return [{ text: raw, lang: "vi" }];

  const tokenLangs = new Array<TtsLang>(wordIndices.length).fill("vi");
  const isStrongEn = wordIndices.map((idx) => isStrongEnglishToken(tokens[idx]));
  const isNeutral = wordIndices.map((idx) => isNeutralEnglishCandidate(tokens[idx]));
  const hasVi = wordIndices.map((idx) => VI_DIACRITIC_RE.test(tokens[idx]));
  const endsMajorClause = wordIndices.map((idx) => /[:;.!?]$/.test(tokens[idx]));

  // Mark clear English islands (>= 2 consecutive English/neutral tokens with >=1 strong EN, or single unmistakable long EN word)
  let i = 0;
  while (i < wordIndices.length) {
    if (hasVi[i]) {
      i++;
      continue;
    }
    const wordOnly = tokens[wordIndices[i]].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    const academicEnSuffixRe =
      /(?:tion|sion|ment|ness|ance|ence|able|ible|ious|eous|logy|graphy|metry|sis|ism|ist|ity|ize|ise)$/i;
    const singleLongUnmistakableEn =
      wordOnly.length >= 10 &&
      /^[a-z]/.test(wordOnly) &&
      isStrongEn[i] &&
      !PROTECTED_VI_TOKENS.has(wordOnly.toLowerCase()) &&
      academicEnSuffixRe.test(wordOnly);

    if (isStrongEn[i]) {
      // Expand run left/right through adjacent neutral English tokens (without crossing Vi diacritics or major clauses)
      let start = i;
      while (
        start > 0 &&
        !hasVi[start - 1] &&
        !endsMajorClause[start - 1] &&
        isNeutral[start - 1] &&
        !/^\d+$/.test(tokens[wordIndices[start - 1]].replace(/[^\p{L}\p{N}]/gu, ""))
      ) {
        start--;
      }
      let end = i;
      while (
        end + 1 < wordIndices.length &&
        !endsMajorClause[end] &&
        !hasVi[end + 1] &&
        (isStrongEn[end + 1] || isNeutral[end + 1])
      ) {
        end++;
      }

      const runLen = end - start + 1;
      const strongCount = isStrongEn.slice(start, end + 1).filter(Boolean).length;
      if ((strongCount >= 2 && runLen >= 2) || singleLongUnmistakableEn) {
        for (let k = start; k <= end; k++) {
          tokenLangs[k] = "en";
        }
        i = end + 1;
        continue;
      }
    }
    i++;
  }

  // Reconstruct segments and merge adjacent identical languages
  const tokenToWordIdx = new Map<number, number>();
  wordIndices.forEach((tokIdx, wIdx) => tokenToWordIdx.set(tokIdx, wIdx));

  const segments: LanguageSpeechSegment[] = [];
  let currentLang: TtsLang = tokenLangs[0];
  let buffer = "";

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx];
    const wIdx = tokenToWordIdx.get(tIdx);
    if (wIdx !== undefined) {
      const lang = tokenLangs[wIdx];
      if (lang !== currentLang && buffer.trim()) {
        segments.push({ text: buffer.trim(), lang: currentLang });
        buffer = "";
      }
      currentLang = lang;
    }
    buffer += tok;
  }
  if (buffer.trim()) {
    segments.push({ text: buffer.trim(), lang: currentLang });
  }

  // Merge any adjacent segments with same lang
  const merged: LanguageSpeechSegment[] = [];
  for (const seg of segments) {
    if (merged.length > 0 && merged[merged.length - 1].lang === seg.lang) {
      merged[merged.length - 1].text = `${merged[merged.length - 1].text} ${seg.text}`.trim();
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

// ============================================================================
// 3. Strict 6-Mode Per-Turn MC Alternation
// ============================================================================

/**
 * Resolves alternating hosts for turn/segment across all 6 modes:
 * - Khởi động solo: alternates per segIdx (even -> KV reads / NH co-hosts)
 * - Khởi động shared: locked to single MC pair for entire shared block, flipped vs last solo
 * - VCNV: alternates per rowIdx (same MC handles prompt, question, answers, verdict; row 4 continues)
 * - Tăng tốc: alternates per qIdx (even -> NH reads / KV confirms)
 * - Về đích: alternates per turnIdx (contestant package, NOT qIdx)
 * - Câu hỏi phụ: alternates per qIdx
 */
export function resolveTurnHosts(
  round: string,
  turnIdx: number = 0,
  options?: {
    segKind?: "solo" | "shared" | "turn";
    sharedStartSegIdx?: number;
    lastSoloSegIdx?: number;
  }
): {
  readingHost: DualMcRole;
  coHost: DualMcRole;
} {
  const normRound = (round || "").toLowerCase();

  if (normRound === "khoidong") {
    const effectiveIdx =
      options?.segKind === "shared" || options?.segKind === "turn"
        ? options.sharedStartSegIdx ??
          (options.lastSoloSegIdx != null ? options.lastSoloSegIdx + 1 : turnIdx)
        : turnIdx;
    const isEven = Math.abs(effectiveIdx) % 2 === 0;
    return {
      readingHost: isEven ? "khanh_vy" : "ngoc_huy",
      coHost: isEven ? "ngoc_huy" : "khanh_vy",
    };
  }

  if (normRound === "vcnv") {
    const isEven = Math.abs(turnIdx) % 2 === 0;
    return {
      readingHost: isEven ? "khanh_vy" : "ngoc_huy",
      coHost: isEven ? "ngoc_huy" : "khanh_vy",
    };
  }

  if (normRound === "tangtoc" || normRound === "vedich" || normRound === "cauhoiphu") {
    const isEven = Math.abs(turnIdx) % 2 === 0;
    return {
      readingHost: isEven ? "ngoc_huy" : "khanh_vy",
      coHost: isEven ? "khanh_vy" : "ngoc_huy",
    };
  }

  return {
    readingHost: "ngoc_huy",
    coHost: "khanh_vy",
  };
}

/**
 * Resolves active MC role based on round, seat, segment, and alternating turns.
 */
export function resolveMCRole(options?: SpeakTTSOptions): DualMcRole {
  if (options?.role === "random" || options?.randomRole) {
    return pickRandomMCRole();
  }
  const explicit = normalizeDualRole(options?.role);
  if (explicit) return explicit;

  const segment = options?.segment || "question";
  const round = options?.round || "khoiDong";
  const seatId = options?.seatId ?? 0;

  if (
    segment === "intro_greeting" ||
    segment === "lobby_greeting" ||
    segment === "opening_duo"
  ) {
    return "khanh_vy";
  }

  if (segment === "round_intro") {
    if (round === "vcnv" || round === "veDich") return "khanh_vy";
    return "ngoc_huy";
  }

  if (segment === "cnv_congratulate" || segment === "cnv_elimination") {
    return pickRandomMCRole();
  }

  // Khởi động
  if (round === "khoiDong") {
    const kdIdx = options?.segIdx ?? options?.turnIdx;
    if (kdIdx != null || options?.sharedStartSegIdx != null) {
      const { readingHost, coHost } = resolveTurnHosts("khoiDong", kdIdx ?? 0, {
        segKind: options?.segKind,
        sharedStartSegIdx: options?.sharedStartSegIdx,
        lastSoloSegIdx: options?.lastSoloSegIdx,
      });
      if (segment === "result" || segment === "buzzer") return coHost;
      return readingHost;
    }
    // Backward compatibility when turnIdx/segIdx is omitted
    if (segment === "result") return "ngoc_huy";
    if (segment === "buzzer") return seatId % 2 === 0 ? "ngoc_huy" : "khanh_vy";
    return seatId % 2 === 0 ? "khanh_vy" : "ngoc_huy";
  }

  // VCNV
  if (round === "vcnv") {
    const rowIdx = options?.rowIdx ?? options?.turnIdx;
    if (segment === "cnv_bell" && rowIdx == null) {
      return pickRandomMCRole();
    }
    if (rowIdx != null) {
      const { readingHost, coHost } = resolveTurnHosts("vcnv", rowIdx);
      if (segment === "buzzer" || segment === "cnv_bell") return coHost;
      return readingHost;
    }
    if (segment === "buzzer" || segment === "cnv_bell") return "ngoc_huy";
    return "khanh_vy";
  }

  // Tăng tốc
  if (round === "tangToc") {
    const idx = options?.qIdx ?? options?.turnIdx;
    if (idx != null) {
      const { readingHost, coHost } = resolveTurnHosts("tangToc", idx);
      if (
        segment === "answers_summary" ||
        segment === "time_callout" ||
        segment === "result" ||
        segment === "explanation" ||
        segment === "explain_answer" ||
        segment === "buzzer"
      ) {
        return coHost;
      }
      return readingHost;
    }
    if (segment === "result") return "ngoc_huy";
    if (segment === "buzzer" || segment === "steal_callout") return "khanh_vy";
    return "ngoc_huy";
  }

  // Về đích
  if (round === "veDich") {
    const idx = options?.turnIdx;
    if (idx != null) {
      const { readingHost, coHost } = resolveTurnHosts("veDich", idx);
      if (
        segment === "result" ||
        segment === "buzzer" ||
        segment === "steal_callout" ||
        segment === "explanation" ||
        segment === "explain_answer"
      ) {
        return coHost;
      }
      return readingHost;
    }
    if (segment === "result" || segment === "buzzer" || segment === "steal_callout") {
      return "khanh_vy";
    }
    return "ngoc_huy";
  }

  // Câu hỏi phụ
  if (round === "cauHoiPhu") {
    const idx = options?.qIdx ?? options?.turnIdx;
    if (idx != null) {
      const { readingHost, coHost } = resolveTurnHosts("cauHoiPhu", idx);
      if (
        segment === "result" ||
        segment === "buzzer" ||
        segment === "explanation" ||
        segment === "explain_answer"
      ) {
        return coHost;
      }
      return readingHost;
    }
    if (segment === "result") return "ngoc_huy";
    if (segment === "buzzer" || segment === "steal_callout") return "khanh_vy";
    return "ngoc_huy";
  }

  if (segment === "result") return "ngoc_huy";
  if (segment === "buzzer" || segment === "steal_callout") return "khanh_vy";
  return "khanh_vy";
}

// ============================================================================
// 4. Engine State, 3D Lip-Sync Broadcast, Server TTS + WebAudio + Fallback
// ============================================================================

let ttsEnabled = true;

if (typeof window !== "undefined") {
  try {
    const stored = window.localStorage?.getItem("olympia_tts_enabled");
    if (stored !== null && stored !== undefined) {
      ttsEnabled = stored === "true" || stored === "1";
    } else {
      try {
        window.localStorage?.setItem("olympia_tts_enabled", "true");
      } catch {}
      ttsEnabled = true;
    }
  } catch {}
}

export function isTtsEnabled(): boolean {
  return ttsEnabled;
}

export function setTtsEnabled(enabled: boolean): void {
  ttsEnabled = enabled;
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem("olympia_tts_enabled", enabled ? "true" : "false");
    } catch {}
    if (!enabled) cancelTTS();
  }
}

let activeTtsSpeaker: ActiveTtsSpeaker = null;
let activePlaybackSegment: TTSSegment | null = null;
let activePlaybackContext: {
  segment: TTSSegment | null;
  round?: string;
  qIdx?: number;
  rowIdx?: number;
} = { segment: null };
let speakerSessionSeq = 0;
let activeSpeakerSessionId = 0;

const INTRO_BRIDGE_SEGMENTS = new Set<TTSSegment>([
  "round_intro",
  "round_transition",
  "opening_duo",
  "contestant_intro",
  "breather",
  "ready_check",
  "intro_greeting",
]);

function isIntroOrBridgeSegment(segment?: TTSSegment | null): boolean {
  return Boolean(segment && INTRO_BRIDGE_SEGMENTS.has(segment));
}

function mapDualMcKindToSegment(kind: TtsSegmentKind): TTSSegment {
  return kind === "greeting"
    ? "intro_greeting"
    : kind === "contestant_intro"
    ? "contestant_intro"
    : kind === "breather"
    ? "breather"
    : kind === "ready_check"
    ? "ready_check"
    : kind === "round_transition"
    ? "round_transition"
    : kind === "summary_item" || kind === "summary_commentary"
    ? "score_summary"
    : kind === "post_match_opening" || kind === "post_match_item"
    ? "post_match_summary"
    : kind === "award_item" || kind === "tie_notice"
    ? "final_awards"
    : kind === "farewell"
    ? "closing_farewell"
    : kind === "hype"
    ? "hype_filler"
    : "round_intro";
}

function isAutoplayBlockedError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    const msg = typeof err === "string" ? err : "";
    return /webaudio_context_suspended|notallowederror|user didn't interact|autoplay/i.test(msg);
  }
  const name = String((err as any).name || "");
  const message = String((err as any).message || "");
  return (
    name === "NotAllowedError" ||
    /webaudio_context_suspended|notallowederror|user didn't interact|autoplay/i.test(message)
  );
}

export function getActivePlaybackSegment(): TTSSegment | null {
  return activePlaybackSegment;
}

function emitTtsLifecycleState(
  state: "preparing" | "speaking" | "idle",
  ctx?: {
    segment?: TTSSegment | null;
    round?: string;
    qIdx?: number;
    rowIdx?: number;
    durationMs?: number;
  }
): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof window.dispatchEvent === "function") {
      const detail = {
        state,
        segment: ctx?.segment ?? activePlaybackContext.segment ?? null,
        round: ctx?.round ?? activePlaybackContext.round,
        qIdx: ctx?.qIdx ?? activePlaybackContext.qIdx,
        rowIdx: ctx?.rowIdx ?? activePlaybackContext.rowIdx,
        ...(typeof ctx?.durationMs === "number" && ctx.durationMs > 0
          ? { durationMs: Math.round(ctx.durationMs) }
          : {}),
      };
      const evt =
        typeof CustomEvent === "function"
          ? new CustomEvent("olympia:tts-state", { detail })
          : ({ type: "olympia:tts-state", detail } as unknown as Event);
      window.dispatchEvent(evt);
    }
  } catch {}
}

let blankCueSeq = 0;

function emitTtsBlankCue(ctx?: {
  blankIndex?: number;
  hasMoreAfter?: boolean;
  round?: string;
  qIdx?: number;
  rowIdx?: number;
}): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof window.dispatchEvent === "function") {
      const detail: TtsBlankCueDetail = {
        cueId: `tts-blank-${Date.now()}-${++blankCueSeq}`,
        blankIndex: ctx?.blankIndex ?? 0,
        hasMoreAfter: Boolean(ctx?.hasMoreAfter),
        round: ctx?.round ?? activePlaybackContext.round,
        qIdx: ctx?.qIdx ?? activePlaybackContext.qIdx,
        rowIdx: ctx?.rowIdx ?? activePlaybackContext.rowIdx,
      };
      const evt =
        typeof CustomEvent === "function"
          ? new CustomEvent("olympia:tts-blank", { detail })
          : ({ type: "olympia:tts-blank", detail } as unknown as Event);
      window.dispatchEvent(evt);
    }
  } catch {}
}

function waitTtsBlankPauseAsync(pauseMs: number, epoch: number): Promise<boolean> {
  if (pauseMs <= 0) return Promise.resolve(epoch === playbackEpoch && !stopRequested);
  return new Promise<boolean>((resolve) => {
    if (epoch !== playbackEpoch || stopRequested) {
      resolve(false);
      return;
    }
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      if (activeAudioCleanup === cancelPause) {
        activeAudioCleanup = null;
      }
      resolve(epoch === playbackEpoch && !stopRequested);
    }, pauseMs);
    const cancelPause = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (activeAudioCleanup === cancelPause) {
        activeAudioCleanup = null;
      }
      const wasAdvance = advanceRequested;
      advanceRequested = false;
      resolve(wasAdvance);
    };
    activeAudioCleanup = cancelPause;
  });
}

function beginTtsSpeakerSession(speaker: DualMcRole, durationMs?: number): number {
  const sessionId = ++speakerSessionSeq;
  activeSpeakerSessionId = sessionId;
  emitTtsSpeaker(speaker);
  emitTtsLifecycleState("speaking", durationMs && durationMs > 0 ? { durationMs } : undefined);
  return sessionId;
}

function endTtsSpeakerSession(sessionId: number): void {
  if (activeSpeakerSessionId === sessionId) {
    activeSpeakerSessionId = 0;
    emitTtsSpeaker(null);
    emitTtsLifecycleState("idle", { segment: null });
  }
}

function emitTtsSpeaker(speaker: ActiveTtsSpeaker): void {
  if (speaker === null) {
    activePlaybackSegment = null;
    activePlaybackContext = { segment: null };
  }
  if (typeof window === "undefined") {
    activeTtsSpeaker = speaker;
    return;
  }
  const prevWindowVal = (window as any).__olympiaTtsSpeaker;
  (window as any).__olympiaTtsSpeaker = speaker;
  if (activeTtsSpeaker === speaker && prevWindowVal === speaker) return;
  activeTtsSpeaker = speaker;
  if (speaker === null) {
    emitTtsLifecycleState("idle", { segment: null });
  }
  try {
    if (typeof window.dispatchEvent === "function") {
      const evt =
        typeof CustomEvent === "function"
          ? new CustomEvent("olympia:tts-speaker", { detail: { speaker } })
          : ({ type: "olympia:tts-speaker", detail: { speaker } } as unknown as Event);
      window.dispatchEvent(evt);
    }
  } catch {}
}

export function getActiveTtsSpeaker(): ActiveTtsSpeaker {
  return activeTtsSpeaker;
}

const DEFAULT_ENDPOINT = "/api/olympia/tts";
const DEFAULT_TIMEOUT_MS = 2600;
const DEFAULT_COOLDOWN_MS = 5000;

let transportConfig: TtsTransportConfig = {
  endpoint: DEFAULT_ENDPOINT,
  timeoutMs: DEFAULT_TIMEOUT_MS,
  cooldownMs: DEFAULT_COOLDOWN_MS,
};

let engineStatus: TtsEngineStatus = {
  mode: "server",
  lastFallbackReason: null,
  lastUpdatedAt: 0,
  serverCooldownUntil: 0,
};

const statusListeners = new Set<(status: TtsEngineStatus) => void>();

function updateEngineStatus(patch: Partial<TtsEngineStatus>): void {
  engineStatus = {
    ...engineStatus,
    ...patch,
    lastUpdatedAt: Date.now(),
  };
  for (const listener of statusListeners) {
    try {
      listener({ ...engineStatus });
    } catch {}
  }
}

export function getTtsEngineMode(): TtsEngineMode {
  return engineStatus.mode;
}

export function getTtsEngineStatus(): TtsEngineStatus {
  return { ...engineStatus };
}

export function resetTtsServerFallback(): void {
  updateEngineStatus({
    mode: "server",
    lastFallbackReason: null,
    serverCooldownUntil: 0,
  });
}

export function configureTtsTransport(config: TtsTransportConfig): void {
  transportConfig = {
    ...transportConfig,
    ...config,
  };
}

export function onTtsEngineStatusChange(
  listener: (status: TtsEngineStatus) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

let cachedViVoices: SpeechSynthesisVoice[] = [];
let cachedEnVoices: SpeechSynthesisVoice[] = [];

export function refreshOlympiaVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    cachedViVoices = voices.filter(
      (v) => v.lang.startsWith("vi") || v.lang === "vi-VN" || v.lang === "vi_VN"
    );
    cachedEnVoices = voices.filter(
      (v) => v.lang.startsWith("en") || v.lang === "en-US" || v.lang === "en-GB"
    );
    return cachedViVoices;
  } catch {
    return [];
  }
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  refreshOlympiaVoices();
  try {
    window.speechSynthesis.onvoiceschanged = () => {
      refreshOlympiaVoices();
    };
  } catch {}
}

let sharedAudioContext: AudioContext | null = null;
const ttsChannelGraphMap = new WeakMap<AudioContext, ChannelRoutingGraph>();
const ttsHtmlMediaSourceMap = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
let ttsChannelListenersBound = false;
const clientTtsPrefetchCache = new Map<string, ArrayBuffer>();
const clientTtsPrefetchInFlight = new Map<string, Promise<ArrayBuffer | null>>();

function ensureTtsChannelListeners(): void {
  if (ttsChannelListenersBound || typeof window === "undefined") return;
  if (typeof window.addEventListener !== "function") return;
  ttsChannelListenersBound = true;
  const applyChannel = (nextChannel?: OlympiaAudioChannel | string | null) => {
    const ctx = sharedAudioContext;
    if (!ctx || (ctx as any).state === "closed") return;
    const graph = ttsChannelGraphMap.get(ctx);
    if (!graph) return;
    const ch =
      nextChannel === "left" || nextChannel === "right" || nextChannel === "both"
        ? nextChannel
        : getStoredOlympiaAudioChannel();
    try {
      applyChannelRoutingGraph(ctx, graph, ch, 0.015);
    } catch {}
  };
  window.addEventListener("olympia_audio_channel_change", (e: Event) => {
    const detail = (e as CustomEvent<{ channel?: OlympiaAudioChannel }>).detail;
    applyChannel(detail?.channel);
  });
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === "olympia_audio_channel" && e.newValue) {
      applyChannel(e.newValue);
    }
  });
}

function getTtsOutputDestination(ctx: AudioContext): AudioNode {
  ensureTtsChannelListeners();
  const existing = ttsChannelGraphMap.get(ctx);
  if (existing) {
    applyChannelRoutingGraph(ctx, existing, getStoredOlympiaAudioChannel(), 0.015);
    return existing.input;
  }
  if (
    typeof ctx.createChannelSplitter === "function" &&
    typeof ctx.createChannelMerger === "function" &&
    typeof ctx.createGain === "function"
  ) {
    try {
      const graph = createChannelRoutingGraph(ctx);
      ttsChannelGraphMap.set(ctx, graph);
      applyChannelRoutingGraph(ctx, graph, getStoredOlympiaAudioChannel(), 0.015);
      return graph.input;
    } catch {}
  }
  return ctx.destination;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    (window as any).AudioContext ||
    (window as any).webkitAudioContext ||
    (globalThis as any).AudioContext;
  if (typeof Ctx !== "function") return null;
  if (
    sharedAudioContext &&
    sharedAudioContext instanceof Ctx &&
    (sharedAudioContext as any).state !== "closed"
  ) {
    return sharedAudioContext;
  }
  try {
    sharedAudioContext = new Ctx();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function getSharedOlympiaAudioContext(): AudioContext | null {
  return getOrCreateAudioContext();
}

export function getSharedOlympiaAudioDestination(ctx: AudioContext): AudioNode {
  return getTtsOutputDestination(ctx);
}

export function unlockOlympiaTTS(): void {
  if (typeof window === "undefined") return;
  if (
    engineStatus.lastFallbackReason &&
    isAutoplayBlockedError(engineStatus.lastFallbackReason)
  ) {
    resetTtsServerFallback();
  }
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }
  } catch {}
  if (!("speechSynthesis" in window)) return;
  try {
    const synth = window.speechSynthesis;
    if (synth.paused && !isOlympiaTtsPausedState) {
      synth.resume();
    }
    const isBusy = Boolean(synth.speaking || synth.pending);
    if (
      unlockedSpeechSynthesisRef !== synth &&
      !isBusy &&
      typeof SpeechSynthesisUtterance === "function"
    ) {
      unlockedSpeechSynthesisRef = synth;
      const silent = new SpeechSynthesisUtterance(" ");
      silent.volume = 0.01;
      silent.rate = 2.0;
      synth.speak(silent);
    }
    refreshOlympiaVoices();
  } catch {}
}

// Playback coordination state
let playbackEpoch = 0;
let activePlaybackPromise: Promise<boolean> | null = null;
let pendingIntroBridgeCount = 0;

export function hasPendingIntroOrBridgeSpeech(): boolean {
  return (
    activePlaybackPromise !== null &&
    (pendingIntroBridgeCount > 0 || isIntroOrBridgeSegment(activePlaybackSegment))
  );
}
let unlockedSpeechSynthesisRef: SpeechSynthesis | null = null;
let activeAbortController: AbortController | null = null;
let activeAudioCleanup: (() => void) | null = null;
let activeFadeStopper: ((fadeMs: number, maxWaitMs: number) => number) | null = null;
let activePauseTimer: any = null;
let activePauseResolver: ((ok: boolean) => void) | null = null;
let currentUtterance: SpeechSynthesisUtterance | null = null;

function clearActivePauseTimer(): void {
  if (activePauseTimer) {
    clearTimeout(activePauseTimer);
    activePauseTimer = null;
  }
  if (activePauseResolver) {
    const r = activePauseResolver;
    activePauseResolver = null;
    try {
      r(false);
    } catch {}
  }
}
let stopRequested = false;
let queuedQuestionEpoch = 0;
let advanceRequested = false;
let lastAdvanceAtMs = 0;
let boundaryCleanupTimer: any = null;
let buzzerPauseTimer: any = null;
let dramaticStealTimer: any = null;
let vcnvBellInterruptTimer: any = null;

export interface ActiveQuestionReadProgress {
  round?: string;
  rowIdx?: number;
  text: string;
  startedAt: number;
  interruptedAt?: number;
  estimatedDurationMs: number;
  actualDurationMs?: number;
  completed: boolean;
}

let activeQuestionProgress: ActiveQuestionReadProgress | null = null;
let activeProgressTrackId: number = 0;

export function resetQuestionReadProgress(): void {
  activeQuestionProgress = null;
  activeProgressTrackId += 1;
}

export function evaluateVcnvQuestionReadState(
  rowIdx?: number,
  now: number = Date.now(),
  threshold: number = 0.75
): {
  hasRecord: boolean;
  completed: boolean;
  fraction: number;
  finishedOrNearlyDone: boolean;
} {
  const prog = activeQuestionProgress;
  if (!prog || prog.round !== "vcnv") {
    return { hasRecord: false, completed: false, fraction: 0, finishedOrNearlyDone: false };
  }
  if (rowIdx != null && prog.rowIdx != null && prog.rowIdx !== rowIdx) {
    return { hasRecord: false, completed: false, fraction: 0, finishedOrNearlyDone: false };
  }
  if (prog.completed) {
    return { hasRecord: true, completed: true, fraction: 1.0, finishedOrNearlyDone: true };
  }
  const dur = Math.max(400, prog.actualDurationMs || prog.estimatedDurationMs);
  const refNow = prog.interruptedAt ?? now;
  const elapsed = Math.max(0, refNow - prog.startedAt);
  const fraction = Math.min(1.0, elapsed / dur);
  return {
    hasRecord: true,
    completed: false,
    fraction,
    finishedOrNearlyDone: fraction >= threshold,
  };
}
let olympiaTtsVolume = 1.0;
let isOlympiaTtsPausedState = false;
let activeGainNodeRef: GainNode | null = null;
let activeHtmlAudioRef: HTMLAudioElement | null = null;

/**
 * Estimates word-boundary offsets (in ms) proportionally across an utterance duration.
 */
export function estimateWordBoundaryOffsetsMs(text: string, durationMs: number): number[] {
  const clean = (text || "").trim();
  if (!clean || !Number.isFinite(durationMs) || durationMs <= 0) return [];
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const weights = words.map((w) => {
    let wt = Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, "").length);
    if (/[,;:]$/.test(w)) wt += 2.5;
    if (/[.!?…]$/.test(w)) wt += 4;
    return wt;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) return [durationMs];

  let cum = 0;
  return weights.map((wt) => {
    cum += wt;
    return Math.round((cum / totalWeight) * durationMs);
  });
}

/**
 * Computes delay (in ms) from `elapsedMs` until the next word/phrase boundary,
 * clamped to `[0, maxWaitMs]`.
 */
export function computeBoundaryStopDelayMs(
  text: string,
  elapsedMs: number,
  durationMs: number,
  maxWaitMs: number = 160
): number {
  const cap = Math.max(0, maxWaitMs);
  if (!text?.trim() || durationMs <= 0 || elapsedMs >= durationMs) return 0;
  const safeElapsed = Math.max(0, elapsedMs);
  const offsets = estimateWordBoundaryOffsetsMs(text, durationMs);
  for (const offset of offsets) {
    if (offset >= safeElapsed) {
      return Math.min(cap, Math.max(0, Math.round(offset - safeElapsed)));
    }
  }
  return Math.min(cap, Math.max(0, Math.round(durationMs - safeElapsed)));
}

/**
 * Natural speech stop mechanism:
 * - WebAudio: schedules GainNode ramp-down at next estimated word boundary (capped by `maxWaitMs`)
 * - HTMLAudioElement: fades volume / pauses at next word boundary
 * - Web Speech: waits for next `onboundary` or computed boundary delay before cancel
 */
export function smoothStopOlympiaTTS(
  fadeMs: number = 45,
  maxWaitMs: number = 160,
  options?: { onlySegments?: TTSSegment[] }
): number {
  if (!options?.onlySegments || options.onlySegments.includes("question")) {
    queuedQuestionEpoch++;
  }
  if (
    options?.onlySegments &&
    (!activePlaybackSegment || !options.onlySegments.includes(activePlaybackSegment))
  ) {
    return 0;
  }
  if (
    activePlaybackSegment === "question" &&
    activeQuestionProgress &&
    !activeQuestionProgress.completed &&
    !activeQuestionProgress.interruptedAt
  ) {
    activeQuestionProgress.interruptedAt = Date.now();
  }
  playbackEpoch++;
  activePlaybackPromise = null;
  pendingIntroBridgeCount = 0;

  if (boundaryCleanupTimer) {
    clearTimeout(boundaryCleanupTimer);
    boundaryCleanupTimer = null;
  }
  clearActivePauseTimer();

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }

  if (activeFadeStopper) {
    const fn = activeFadeStopper;
    activeFadeStopper = null;
    return fn(fadeMs, maxWaitMs);
  }

  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    activeSpeakerSessionId = 0;
    emitTtsSpeaker(null);
    return 0;
  }

  if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
    currentUtterance = null;
    activeSpeakerSessionId = 0;
    emitTtsSpeaker(null);
    return 0;
  }

  stopRequested = true;
  const delay = Math.max(30, Math.min(fadeMs, maxWaitMs));
  const executeCancel = () => {
    try {
      // Preserve active contestant Web Speech utterance so MC stop never clips a speaking contestant
      if (activeContestantVoiceCount === 0) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    stopRequested = false;
    currentUtterance = null;
    activeSpeakerSessionId = 0;
    emitTtsSpeaker(null);
    if (boundaryCleanupTimer) {
      clearTimeout(boundaryCleanupTimer);
      boundaryCleanupTimer = null;
    }
  };

  boundaryCleanupTimer = setTimeout(executeCancel, delay);
  return delay;
}

export const smoothStopTTS = smoothStopOlympiaTTS;

export function cancelBuzzerInterrupt(): void {
  if (buzzerPauseTimer) {
    clearTimeout(buzzerPauseTimer);
    buzzerPauseTimer = null;
  }
}

export function cancelDramaticStealCall(): void {
  if (dramaticStealTimer) {
    clearTimeout(dramaticStealTimer);
    dramaticStealTimer = null;
  }
}

export function cancelQuestionTTS(): void {
  queuedQuestionEpoch++;
  if (activePlaybackSegment !== "question") return;
  cancelTTS();
}

export function cancelTTS(): void {
  if (
    activePlaybackSegment === "question" &&
    activeQuestionProgress &&
    !activeQuestionProgress.completed &&
    !activeQuestionProgress.interruptedAt
  ) {
    activeQuestionProgress.interruptedAt = Date.now();
  }
  playbackEpoch++;
  activePlaybackPromise = null;
  pendingIntroBridgeCount = 0;
  stopRequested = false;
  activePlaybackSegment = null;

  if (boundaryCleanupTimer) {
    clearTimeout(boundaryCleanupTimer);
    boundaryCleanupTimer = null;
  }
  clearActivePauseTimer();
  cancelBuzzerInterrupt();
  cancelDramaticStealCall();

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }

  activeFadeStopper = null;
  if (activeAudioCleanup) {
    const cleanup = activeAudioCleanup;
    activeAudioCleanup = null;
    try {
      cleanup();
    } catch {}
  }

  currentUtterance = null;
  activeSpeakerSessionId = 0;
  emitTtsSpeaker(null);

  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {}
}

/**
 * Resets all per-session TTS state across sandbox room switches, deletions, and lobby resets
 * without erasing persisted user settings (`ttsEnabled`, `olympiaTtsVolume`, `ttsBaseRate`).
 */
const recentSpokenUtterances = new Map<string, number>();

export function resetOlympiaTtsSession(): void {
  recentSpokenUtterances.clear();
  cancelTTS();
  isOlympiaTtsPausedState = false;
  activeGainNodeRef = null;
  activeHtmlAudioRef = null;
  unlockedSpeechSynthesisRef = null;
  if (sharedAudioContext && (sharedAudioContext as any).state === "closed") {
    sharedAudioContext = null;
  }
  resetTtsServerFallback();
  cancelVcnvBellInterrupt();
  resetQuestionReadProgress();
  resetBuzzerTurnState();
  clientTtsPrefetchCache.clear();
  clientTtsPrefetchInFlight.clear();
  lastHypeFiller = null;
  lastStealPrompt = null;
}

export function getOlympiaTtsVolume(): number {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage?.getItem("olympia_tts_volume");
      if (saved != null) {
        const parsed = parseFloat(saved);
        if (Number.isFinite(parsed)) return Math.max(0, Math.min(1, parsed));
      }
    } catch {}
  }
  return olympiaTtsVolume;
}

export function setOlympiaTtsVolume(volume: number): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1.0));
  olympiaTtsVolume = clamped;
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem("olympia_tts_volume", String(clamped));
    } catch {}
  }
  if (activeGainNodeRef) {
    try {
      const ctx = getOrCreateAudioContext();
      if (ctx) {
        activeGainNodeRef.gain.setValueAtTime(clamped, ctx.currentTime);
      } else {
        activeGainNodeRef.gain.value = clamped;
      }
    } catch {}
  }
  if (activeHtmlAudioRef) {
    try {
      activeHtmlAudioRef.volume = clamped;
    } catch {}
  }
}

export function isOlympiaTtsPaused(): boolean {
  return isOlympiaTtsPausedState;
}

export function pauseOlympiaTTS(): void {
  isOlympiaTtsPausedState = true;
  if (typeof window === "undefined") return;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === "running" && typeof ctx.suspend === "function") {
      void ctx.suspend().catch(() => {});
    }
  } catch {}
  if ("speechSynthesis" in window) {
    try {
      if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
      }
    } catch {}
  }
  if (activeHtmlAudioRef && !activeHtmlAudioRef.paused) {
    try {
      activeHtmlAudioRef.pause();
    } catch {}
  }
}

export function resumeOlympiaTTS(): void {
  isOlympiaTtsPausedState = false;
  if (typeof window === "undefined") return;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }
  } catch {}
  if ("speechSynthesis" in window) {
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {}
  }
  if (activeHtmlAudioRef && activeHtmlAudioRef.paused) {
    try {
      void activeHtmlAudioRef.play().catch(() => {});
    } catch {}
  }
}

export function skipOlympiaTTS(): void {
  advanceRequested = false;
  smoothStopOlympiaTTS(30, 80);
}

/**
 * Advances past ONLY the currently speaking MC line (or inter-line pause) so the next
 * queued segment / default MC dialogue begins immediately without aborting the queue.
 */
export function advanceOlympiaTTS(): boolean {
  const nowMs = Date.now();
  if (nowMs - lastAdvanceAtMs < 150) {
    return true;
  }
  lastAdvanceAtMs = nowMs;
  isOlympiaTtsPausedState = false;
  if (typeof window === "undefined") return false;
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }
  } catch {}
  if (boundaryCleanupTimer) {
    clearTimeout(boundaryCleanupTimer);
    boundaryCleanupTimer = null;
  }
  stopRequested = false;

  if (activePauseTimer || activePauseResolver) {
    if (activePauseTimer) {
      clearTimeout(activePauseTimer);
      activePauseTimer = null;
    }
    if (activePauseResolver) {
      const r = activePauseResolver;
      activePauseResolver = null;
      try {
        r(true);
      } catch {}
    }
    return true;
  }

  if (activeAudioCleanup) {
    const cleanup = activeAudioCleanup;
    activeAudioCleanup = null;
    advanceRequested = true;
    try {
      cleanup();
    } catch {}
    advanceRequested = false;
    return true;
  }

  if ("speechSynthesis" in window && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
    advanceRequested = true;
    try {
      window.speechSynthesis.cancel();
    } catch {}
    advanceRequested = false;
    return true;
  }

  return Boolean(activePlaybackPromise);
}

export function replayCurrentQuestionTTS(): void {
  smoothStopOlympiaTTS(30, 80);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("olympia:tts-replay"));
  }
}

export function speakTimerExpiredTTS(round?: string, options?: SpeakTTSOptions): void {
  if (!ttsEnabled || typeof window === "undefined") return;
  const role = options?.role || "ngoc_huy";
  speakOlympiaTTS("Hết giờ!", {
    ...options,
    role,
    segment: "question",
    round,
  });
}

function cancelPlaybackOnly(): void {
  if (
    activePlaybackSegment === "question" &&
    activeQuestionProgress &&
    !activeQuestionProgress.completed &&
    !activeQuestionProgress.interruptedAt
  ) {
    activeQuestionProgress.interruptedAt = Date.now();
  }
  playbackEpoch++;
  activePlaybackPromise = null;
  pendingIntroBridgeCount = 0;
  stopRequested = false;
  activePlaybackSegment = null;

  if (boundaryCleanupTimer) {
    clearTimeout(boundaryCleanupTimer);
    boundaryCleanupTimer = null;
  }
  clearActivePauseTimer();

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }

  activeFadeStopper = null;
  if (activeAudioCleanup) {
    const cleanup = activeAudioCleanup;
    activeAudioCleanup = null;
    try {
      cleanup();
    } catch {}
  }

  currentUtterance = null;
  activeSpeakerSessionId = 0;
  emitTtsSpeaker(null);

  if (typeof window !== "undefined" && "speechSynthesis" in window && activeContestantVoiceCount === 0) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

function cleanVoiceNameForGender(name: string): string {
  return name
    .replace(/\s*[-–(].*$/i, "") // strips "- Vietnamese (Vietnam)"
    .replace(/\bvi[eệ]t\s*nam(?:ese)?\b/gi, "")
    .replace(/\bvietnam(?:ese)?\b/gi, "")
    .replace(/\bvi-vn\b/gi, "")
    .trim();
}

function selectSeparatedVoices(
  voices: SpeechSynthesisVoice[],
  femaleRegex: RegExp,
  maleRegex: RegExp
): { khanh_vy: SpeechSynthesisVoice | null; ngoc_huy: SpeechSynthesisVoice | null } {
  if (voices.length === 0) return { khanh_vy: null, ngoc_huy: null };

  if (voices.length === 1) {
    const v = voices[0];
    const cleaned = cleanVoiceNameForGender(v.name);
    const isMale = maleRegex.test(cleaned) && !femaleRegex.test(cleaned);
    const isFemale = femaleRegex.test(cleaned) && !maleRegex.test(cleaned);
    return {
      khanh_vy: isMale ? null : v,
      ngoc_huy: isFemale ? null : v,
    };
  }

  // 1. Find best female voice for Khánh Vy (matches female, avoids male; fallback to neutral)
  let kvIdx = voices.findIndex((v) => {
    const c = cleanVoiceNameForGender(v.name);
    return femaleRegex.test(c) && !maleRegex.test(c);
  });
  if (kvIdx < 0) {
    kvIdx = voices.findIndex((v) => femaleRegex.test(cleanVoiceNameForGender(v.name)));
  }
  if (kvIdx < 0) {
    // Pick gender-neutral voice (does not match male)
    kvIdx = voices.findIndex((v) => !maleRegex.test(cleanVoiceNameForGender(v.name)));
  }
  // If all voices are explicitly male, kvIdx remains -1 (do not cross-assign male voice to Khánh Vy)

  // 2. Find best male voice for Ngọc Huy (matches male, avoids female; fallback to neutral)
  let nhIdx = voices.findIndex((v, i) => {
    if (i === kvIdx) return false;
    const c = cleanVoiceNameForGender(v.name);
    return maleRegex.test(c) && !femaleRegex.test(c);
  });
  if (nhIdx < 0) {
    nhIdx = voices.findIndex(
      (v, i) => i !== kvIdx && maleRegex.test(cleanVoiceNameForGender(v.name))
    );
  }
  if (nhIdx < 0) {
    // Pick gender-neutral voice (does not match female)
    nhIdx = voices.findIndex(
      (v, i) => i !== kvIdx && !femaleRegex.test(cleanVoiceNameForGender(v.name))
    );
  }
  // If all voices are explicitly female, nhIdx remains -1 (do not cross-assign female voice to Ngọc Huy)

  return {
    khanh_vy: kvIdx >= 0 ? (voices[kvIdx] ?? null) : null,
    ngoc_huy: nhIdx >= 0 ? (voices[nhIdx] ?? null) : null,
  };
}

/**
 * Resolves browser Web Speech API voice and acoustic parameters for MC role & language.
 * Enforces strict dual MC voice separation and mutual exclusion.
 */
export function resolveMCVoiceConfig(
  role: DualMcRole,
  lang: TtsLang = "vi",
  customConfig?: McVoiceCustomization
): {
  voice: SpeechSynthesisVoice | null;
  pitch: number;
  rate?: number;
} {
  const customVoiceSetting =
    customConfig ||
    activeCustomTtsScripts?.mcVoiceConfig?.[role] ||
    (role === "khanh_vy"
      ? activeCustomTtsScripts?.mcVoiceConfig?.khanhVy
      : activeCustomTtsScripts?.mcVoiceConfig?.ngocHuy);

  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    const defaultPitch = role === "khanh_vy" ? 1.12 : 0.88;
    const defaultRate = 1.16;
    const pitch = customVoiceSetting?.pitch !== undefined ? customVoiceSetting.pitch : defaultPitch;
    const rate = customVoiceSetting?.rate !== undefined ? customVoiceSetting.rate : defaultRate;
    return { voice: null, pitch, rate };
  }

  refreshOlympiaVoices();

  // If host selected a specific custom voiceURI in TTS Manager, prioritize it
  if (customVoiceSetting?.voiceURI) {
    const all = window.speechSynthesis.getVoices();
    const matched = all.find(
      (v) => v.voiceURI === customVoiceSetting.voiceURI || v.name === customVoiceSetting.voiceURI
    );
    if (matched) {
      const defaultPitch = role === "khanh_vy" ? 1.12 : 0.88;
      const pitch = customVoiceSetting.pitch !== undefined ? customVoiceSetting.pitch : defaultPitch;
      return { voice: matched, pitch, rate: customVoiceSetting.rate };
    }
  }

  const isEn = lang === "en";
  const pool = isEn ? cachedEnVoices : cachedViVoices;

  const femaleRegex = isEn
    ? /\b(?:jenny|aria|samantha|victoria|karen|zira|female)\b/i
    : /\b(?:hoaimy|female|loan|nữ|linh|mai|chi|ha|huong)\b/i;
  const maleRegex = isEn
    ? /\b(?:guy|andrew|daniel|alex|david|mark|male)\b/i
    : /\b(?:namminh|male|an|nam|minh|trung|huy|duc|thanh|khoi)\b/i;

  const separated = selectSeparatedVoices(pool, femaleRegex, maleRegex);
  const selectedVoice = role === "khanh_vy" ? separated.khanh_vy : separated.ngoc_huy;

  // Acoustic separation when only 1 voice exists or when voices are single-gender / shared
  const isAcousticDifferentiated =
    pool.length === 1 ||
    (pool.length > 1 &&
      (separated.khanh_vy === null ||
        separated.ngoc_huy === null ||
        separated.khanh_vy === separated.ngoc_huy ||
        separated.khanh_vy?.name === separated.ngoc_huy?.name));

  const defaultPitch = isAcousticDifferentiated
    ? (role === "khanh_vy" ? 1.16 : 0.84)
    : (role === "khanh_vy" ? 1.12 : 0.88);
  const defaultRate = isAcousticDifferentiated
    ? (role === "khanh_vy" ? 1.05 : 1.00)
    : (role === "khanh_vy" ? 1.05 : 1.04);

  const pitch = customVoiceSetting?.pitch !== undefined ? customVoiceSetting.pitch : defaultPitch;
  const rate = customVoiceSetting?.rate !== undefined ? customVoiceSetting.rate : defaultRate;

  return { voice: selectedVoice, pitch, rate };
}

function shouldAttemptServerTts(options?: SpeakTTSOptions): boolean {
  if (typeof window === "undefined") return false;
  if (options?.engine === "webspeech") return false;
  if (Date.now() < engineStatus.serverCooldownUntil) return false;

  const isOffline =
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    (typeof window !== "undefined" && (window.navigator as any)?.onLine === false);
  if (isOffline) return false;

  const hasCustomFetch = typeof transportConfig.fetchImpl === "function";
  const hasGlobalFetch = typeof globalThis.fetch === "function";
  if (!hasCustomFetch && !hasGlobalFetch) return false;

  if (hasCustomFetch) return true;

  // In browser environments where origin is available for relative /api/olympia/tts fetch
  const origin = window.location?.origin;
  const hasValidOrigin = typeof origin === "string" && /^https?:\/\/|^file:\/\//i.test(origin);
  if (hasValidOrigin) {
    return true;
  }

  if (options?.preferServer || options?.engine === "server") {
    return true;
  }

  return false;
}

const TTS_BLANK_PAUSE_MS = 900;

/**
 * Determines whether an ellipsis (`...` / `…`) at `[matchStart, matchEnd)` in `fullText`
 * represents a fill-in-the-blank placeholder (`ô trống`) vs `"vân vân"` (`etc.`) or a dramatic pause.
 */
export function isEllipsisFillInBlank(
  fullText: string,
  matchStart: number,
  matchEnd: number
): boolean {
  const before = fullText.slice(0, matchStart);
  const after = fullText.slice(matchEnd);

  // 1. Explicit "v.v..." / "vân vân..." / "etc..." -> NEVER a blank
  if (/(?:^|[^\p{L}\p{N}])(?:v\.?\s*v|vân\s+vân|etc)\.?\s*$/iu.test(before)) {
    return false;
  }

  const hasPromptBlankKeyword =
    /(?<![\p{L}\p{N}])(?:điền|còn\s+thiếu|chỗ\s+trống|ô\s+trống|chỗ\s+chấm|dấu\s+ba\s+chấm|hoàn\s+thành|hoàn\s+thiện|thay\s+cho\s+dấu)(?![\p{L}\p{N}])/iu.test(
      fullText
    );

  // 2. Enumeration list ("vân vân"): e.g. "như He, Ne, Ar... có lớp vỏ..." or "Hà Nội, Hải Phòng, Đà Nẵng,..."
  const clauseBefore = before.split(/[.!?;:\n"“'‘«(]/).pop() ?? before;
  const endsAtClauseBoundary = /^\s*(?:[)\]”"’'».,;!?]|$)/.test(after);
  if (!hasPromptBlankKeyword) {
    const hasListIntroducer =
      /(?<![\p{L}\p{N}])(?:như|như\s+là|bao\s+gồm|gồm\s+có|ví\s+dụ|chẳng\s+hạn|kể\s+cả)(?![\p{L}\p{N}])/iu.test(
        clauseBefore
      );
    if (hasListIntroducer && clauseBefore.includes(",")) {
      return false;
    }
  }
  if (endsAtClauseBoundary && !hasPromptBlankKeyword) {
    const commaParts = clauseBefore
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (commaParts.length >= 3) {
      const tailItemsShort = commaParts
        .slice(-2)
        .every((item) => item.split(/\s+/).filter(Boolean).length <= 4);
      const isRepeatedRefrain =
        commaParts.length >= 2 &&
        commaParts[commaParts.length - 1].toLowerCase() ===
          commaParts[commaParts.length - 2].toLowerCase();
      if (tailItemsShort && !isRepeatedRefrain) {
        return false;
      }
    }
    if (/,\s*$/.test(before) && commaParts.length >= 2) {
      const isRepeatedRefrain =
        commaParts[commaParts.length - 1].toLowerCase() ===
        commaParts[commaParts.length - 2].toLowerCase();
      if (!isRepeatedRefrain) {
        return false;
      }
    }
  }

  // 3. Inside quotation marks ("...", “...”, '...', ‘...’, «...») -> Fill-in-the-blank
  const openDouble = (before.match(/"/g)?.length ?? 0) % 2 === 1 && after.includes('"');
  const openCurlyDouble = before.lastIndexOf("“") > before.lastIndexOf("”") && after.includes("”");
  const openCurlySingle = before.lastIndexOf("‘") > before.lastIndexOf("’") && after.includes("’");
  const openGuillemet = before.lastIndexOf("«") > before.lastIndexOf("»") && after.includes("»");
  const openSingleCount = before.match(/(?:^|[\s(:;])'/g)?.length ?? 0;
  const closeSingleCount = before.match(/'(?=[\s.,!?;:)]|$)/g)?.length ?? 0;
  const openStraightSingle =
    openSingleCount > closeSingleCount && /'(?=[\s.,!?;:)]|$)/.test(after);
  if (openDouble || openCurlyDouble || openCurlySingle || openGuillemet || openStraightSingle) {
    return true;
  }

  // 4. Explicit fill-in-the-blank instruction in prompt
  if (hasPromptBlankKeyword) {
    return true;
  }

  // 5. Mid-clause blank followed by continuing words
  const trimmedAfter = after.replace(/^[\s,]+/, "");
  if (/^[\p{Ll}\p{N}]/u.test(trimmedAfter)) {
    return true;
  }
  if (/\s$/.test(before) && /^\s/.test(after) && /^[\p{L}\p{N}]/u.test(trimmedAfter)) {
    return true;
  }
  if (!/[\p{L}\p{N}]/u.test(before) && /^[\p{L}\p{N}]/u.test(trimmedAfter)) {
    // Question starts directly with "... <continuation>"
    return true;
  }

  // 6. Clause-final blank after colon/equals/arrow or incomplete syntactic head in a quote/formula question
  if (/[:=→]\s*$/.test(before) || /-\s*>\s*$/.test(before)) {
    return true;
  }
  const hasQuoteGenreCue =
    /\b(?:câu\s+thơ|ca\s+dao|tục\s+ngữ|thành\s+ngữ|danh\s+ngôn|khẩu\s+hiệu|lời\s+bài\s+hát|câu\s+hát|câu\s+nói|nhận\s+định|phương\s+trình|công\s+thức|dãy\s+số|quy\s+luật)\b/iu.test(
      fullText
    );
  if (
    hasQuoteGenreCue &&
    /\b(?:là|bằng|thành|như|thì|của|ở|tại|vào|với|hơn|càng|chẳng)\s*$/iu.test(before)
  ) {
    return true;
  }

  return false;
}

/**
 * Splits a raw question string at genuine fill-in-the-blank markers (`...`, `…`, `___`, `(...)`, `[...]`),
 * preserving non-blank `"vân vân"` ellipses untouched.
 */
export function splitQuestionFillInBlanks(rawText: string): QuestionBlankPart[] {
  if (!rawText || !rawText.trim()) return [];
  const candidateRe =
    /\(\s*(?:\.{2,}|…+|_+)\s*\)|\[\s*(?:\.{2,}|…+|_+)\s*\]|_{2,}|(?:\.\s*\.\s*\.[\s.]*|…+)/gu;

  const blankSpans: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = candidateRe.exec(rawText)) !== null) {
    const token = m[0];
    const start = m.index;
    const end = start + token.length;
    const isExplicitBracketOrUnderscore =
      token.startsWith("(") || token.startsWith("[") || token.startsWith("_");
    if (isExplicitBracketOrUnderscore || isEllipsisFillInBlank(rawText, start, end)) {
      blankSpans.push({ start, end });
    }
  }

  if (blankSpans.length === 0) {
    return [{ text: rawText }];
  }

  const cleanPartText = (s: string): string =>
    s
      .replace(/^[\s"'“”‘’«».,;:!?)\]]+/, (lead) => (lead.includes("(") ? "(" : " "))
      .replace(/[\s"'“”‘’«»]+$/, "")
      .trim();

  const parts: QuestionBlankPart[] = [];
  let cursor = 0;
  let pendingBlankBefore = false;

  for (const span of blankSpans) {
    const rawSlice = rawText.slice(cursor, span.start);
    const hasSpoken = /[\p{L}\p{N}]/u.test(rawSlice);
    if (hasSpoken) {
      const cleaned = cleanPartText(rawSlice) || rawSlice.trim();
      parts.push({
        text: cleaned,
        ...(pendingBlankBefore ? { blankBefore: true } : {}),
        blankAfter: true,
      });
      pendingBlankBefore = false;
    } else if (parts.length > 0) {
      parts[parts.length - 1].blankAfter = true;
    } else {
      pendingBlankBefore = true;
    }
    cursor = span.end;
  }

  const tailSlice = rawText.slice(cursor);
  if (/[\p{L}\p{N}]/u.test(tailSlice)) {
    const cleanedTail = cleanPartText(tailSlice) || tailSlice.trim();
    parts.push({
      text: cleanedTail,
      ...(pendingBlankBefore ? { blankBefore: true } : {}),
    });
  } else if (pendingBlankBefore && parts.length > 0) {
    parts[parts.length - 1].blankAfter = true;
  }

  return parts.length > 0 ? parts : [{ text: rawText }];
}

export function hasFillInBlankEllipsis(rawText: string): boolean {
  const parts = splitQuestionFillInBlanks(rawText);
  return parts.some((p) => Boolean(p.blankBefore || p.blankAfter));
}

function prepareSinglePartLanguageSegments(
  partText: string,
  forcedLang: TtsLang | null
): LanguageSpeechSegment[] {
  if (forcedLang) {
    const clean = forcedLang === "vi" ? normalizeVietnameseTTS(partText) : partText.trim();
    return clean ? [{ text: clean, lang: forcedLang }] : [];
  }
  const segments = segmentMixedLanguageText(partText);
  return segments
    .map((s) => ({
      lang: s.lang,
      text: s.lang === "vi" ? normalizeVietnameseTTS(s.text) : s.text.trim(),
    }))
    .filter((s) => Boolean(s.text));
}

function prepareLanguageSegments(
  rawText: string,
  options?: SpeakTTSOptions
): LanguageSpeechSegment[] {
  const forcedLang = options?.lang && options.lang !== "auto" ? options.lang : null;
  const isQuestionSegment = (options?.segment ?? "question") === "question";

  if (!isQuestionSegment) {
    return prepareSinglePartLanguageSegments(rawText, forcedLang);
  }

  const parts = splitQuestionFillInBlanks(rawText);
  if (parts.length <= 1 && !parts[0]?.blankBefore && !parts[0]?.blankAfter) {
    return prepareSinglePartLanguageSegments(rawText, forcedLang);
  }

  const allSegments: LanguageSpeechSegment[] = [];
  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const part = parts[pIdx];
    const subSegs = prepareSinglePartLanguageSegments(part.text, forcedLang);
    if (subSegs.length === 0) continue;
    if (part.blankBefore) {
      subSegs[0].blankCueBefore = true;
      subSegs[0].pauseBeforeBlankMs = TTS_BLANK_PAUSE_MS;
    }
    if (part.blankAfter) {
      const hasSubsequentSpoken = parts
        .slice(pIdx + 1)
        .some((nxt) => /[\p{L}\p{N}]/u.test(nxt.text));
      const lastSub = subSegs[subSegs.length - 1];
      lastSub.blankCueAfter = true;
      lastSub.pauseAfterBlankMs = hasSubsequentSpoken ? TTS_BLANK_PAUSE_MS : 0;
    }
    allSegments.push(...subSegs);
  }

  return allSegments;
}

function speakWebSpeechSegmentSync(
  seg: LanguageSpeechSegment,
  role: DualMcRole,
  rate: number,
  epoch: number,
  onDone: (completed: boolean) => void,
  options?: SpeakTTSOptions
): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onDone(false);
    return;
  }
  if (typeof SpeechSynthesisUtterance !== "function") {
    onDone(false);
    return;
  }

  let watchdogTimer: any = null;
  const clearWatchdog = () => {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };
  let cleanupFn: (() => void) | null = null;

  try {
    const { voice, pitch, rate: voiceRate } = resolveMCVoiceConfig(role, seg.lang, options?.voiceConfig);
    const utterance = new SpeechSynthesisUtterance(seg.text);
    utterance.lang = seg.lang === "en" ? "en-US" : "vi-VN";
    utterance.pitch = pitch;
    utterance.rate = options?.baseRate !== undefined ? rate : (voiceRate ?? rate);
    if (voice) utterance.voice = voice;

    const speechStartedAt = Date.now();
    let settled = false;
    let speakerSessionId = 0;

    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      clearWatchdog();
      if (cleanupFn && activeAudioCleanup === cleanupFn) {
        activeAudioCleanup = null;
      }
      activeFadeStopper = null;
      if (currentUtterance === utterance) {
        currentUtterance = null;
      }
      try {
        utterance.onend = null;
        utterance.onerror = null;
        utterance.onboundary = null;
      } catch {}
      endTtsSpeakerSession(speakerSessionId);
      onDone(completed);
    };

    const scheduleWatchdog = (delayMs: number) => {
      clearWatchdog();
      watchdogTimer = setTimeout(() => {
        watchdogTimer = null;
        if (settled) return;
        if (isOlympiaTtsPausedState) {
          scheduleWatchdog(3000);
          return;
        }
        if (currentUtterance === utterance) {
          try {
            window.speechSynthesis.cancel();
          } catch {}
        }
        finish(epoch === playbackEpoch && !stopRequested);
      }, delayMs);
      if (typeof watchdogTimer?.unref === "function") {
        watchdogTimer.unref();
      }
    };

    cleanupFn = () => {
      const wasAdvance = advanceRequested;
      advanceRequested = false;
      finish(wasAdvance);
    };
    activeAudioCleanup = cleanupFn;

    activeFadeStopper = (fadeMs: number, maxWaitMs: number) => {
      const wordCount = seg.text.split(/\s+/).filter(Boolean).length;
      const estDurationMs = Math.max(400, (wordCount / Math.max(0.5, rate * 2.5)) * 1000);
      const elapsedMs = Date.now() - speechStartedAt;
      const boundaryWait = computeBoundaryStopDelayMs(seg.text, elapsedMs, estDurationMs, maxWaitMs);
      const delay = Math.max(Math.min(Math.max(30, fadeMs), maxWaitMs), boundaryWait);
      stopRequested = true;
      boundaryCleanupTimer = setTimeout(() => {
        try {
          window.speechSynthesis.cancel();
        } catch {}
        stopRequested = false;
        boundaryCleanupTimer = null;
        finish(false);
      }, delay);
      return delay;
    };

    utterance.onboundary = () => {
      if (stopRequested) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
        stopRequested = false;
        if (boundaryCleanupTimer) {
          clearTimeout(boundaryCleanupTimer);
          boundaryCleanupTimer = null;
        }
        finish(false);
      }
    };

    utterance.onend = () => finish(epoch === playbackEpoch && !stopRequested);
    utterance.onerror = () => finish(false);

    if (window.speechSynthesis.paused && !isOlympiaTtsPausedState) {
      try {
        window.speechSynthesis.resume();
      } catch {}
    }

    currentUtterance = utterance;
    speakerSessionId = beginTtsSpeakerSession(role);
    window.speechSynthesis.speak(utterance);

    if (!settled) {
      const effectiveRate = Math.max(0.5, utterance.rate || rate || 1.0);
      const wordCount = seg.text.split(/\s+/).filter(Boolean).length;
      const estDurationMs = Math.max(800, (wordCount / (effectiveRate * 2.2)) * 1000);
      scheduleWatchdog(Math.round(estDurationMs + 3000));
    }
  } catch {
    clearWatchdog();
    if (cleanupFn && activeAudioCleanup === cleanupFn) {
      activeAudioCleanup = null;
    }
    activeFadeStopper = null;
    emitTtsSpeaker(null);
    onDone(false);
  }
}

function speakWebSpeechSegmentsSync(
  segments: LanguageSpeechSegment[],
  role: DualMcRole,
  rate: number,
  epoch: number,
  options?: SpeakTTSOptions,
  resolvePromise?: (val: boolean) => void
): void {
  if (segments.length === 0 || epoch !== playbackEpoch) {
    resolvePromise?.(false);
    return;
  }

  const savedCtx = { ...activePlaybackContext };
  let idx = 0;
  let blankOrdinal = 0;
  const runNext = () => {
    if (epoch !== playbackEpoch) {
      emitTtsSpeaker(null);
      resolvePromise?.(false);
      return;
    }
    if (idx >= segments.length) {
      emitTtsSpeaker(null);
      options?.onEnd?.();
      resolvePromise?.(true);
      return;
    }
    const segIdx = idx++;
    const seg = segments[segIdx];
    const speakSegNow = () => {
      activePlaybackSegment = savedCtx.segment;
      activePlaybackContext = { ...savedCtx };
      speakWebSpeechSegmentSync(
        seg,
        role,
        rate,
        epoch,
        (completed) => {
          if (!completed || epoch !== playbackEpoch) {
            resolvePromise?.(false);
            return;
          }
          if (seg.blankCueAfter) {
            const hasMoreAfter = segIdx + 1 < segments.length;
            const pauseMs = seg.pauseAfterBlankMs ?? 0;
            activePlaybackSegment = savedCtx.segment;
            activePlaybackContext = { ...savedCtx };
            if (hasMoreAfter && pauseMs > 0) {
              emitTtsLifecycleState("speaking", {
                ...savedCtx,
                durationMs: pauseMs + 2500,
              });
            }
            emitTtsBlankCue({
              blankIndex: blankOrdinal++,
              hasMoreAfter,
              round: options?.round ?? savedCtx.round,
              qIdx: options?.qIdx ?? savedCtx.qIdx,
              rowIdx: options?.rowIdx ?? savedCtx.rowIdx,
            });
            if (pauseMs > 0 && hasMoreAfter) {
              void waitTtsBlankPauseAsync(pauseMs, epoch).then((ok) => {
                if (!ok || epoch !== playbackEpoch) {
                  emitTtsSpeaker(null);
                  resolvePromise?.(false);
                  return;
                }
                runNext();
              });
              return;
            }
          }
          runNext();
        },
        options
      );
    };

    if (seg.blankCueBefore) {
      const pauseMs = seg.pauseBeforeBlankMs ?? TTS_BLANK_PAUSE_MS;
      activePlaybackSegment = savedCtx.segment;
      activePlaybackContext = { ...savedCtx };
      emitTtsLifecycleState("speaking", {
        ...savedCtx,
        durationMs: pauseMs + 2500,
      });
      emitTtsBlankCue({
        blankIndex: blankOrdinal++,
        hasMoreAfter: true,
        round: options?.round ?? savedCtx.round,
        qIdx: options?.qIdx ?? savedCtx.qIdx,
        rowIdx: options?.rowIdx ?? savedCtx.rowIdx,
      });
      void waitTtsBlankPauseAsync(pauseMs, epoch).then((ok) => {
        if (!ok || epoch !== playbackEpoch) {
          emitTtsSpeaker(null);
          resolvePromise?.(false);
          return;
        }
        speakSegNow();
      });
      return;
    }

    speakSegNow();
  };
  runNext();
}

function buildClientClonePayload(clone?: McVoiceCloneConfig): McVoiceCloneConfig | undefined {
  if (!clone || !clone.enabled) return undefined;
  return {
    enabled: true,
    provider: clone.provider || "local_profile",
    ...(clone.profileId ? { profileId: clone.profileId.trim() } : {}),
    ...(clone.voiceId ? { voiceId: clone.voiceId.trim() } : {}),
    ...(clone.sampleUrl ? { sampleUrl: clone.sampleUrl.trim() } : {}),
    ...(clone.sampleName ? { sampleName: clone.sampleName.trim() } : {}),
    ...(clone.endpointUrl ? { endpointUrl: clone.endpointUrl.trim() } : {}),
    ...(clone.apiKey ? { apiKey: clone.apiKey.trim() } : {}),
    ...(typeof clone.targetPitchHz === "number" && Number.isFinite(clone.targetPitchHz)
      ? { targetPitchHz: clone.targetPitchHz }
      : {}),
    ...(typeof clone.pitchRatio === "number" && Number.isFinite(clone.pitchRatio)
      ? { pitchRatio: clone.pitchRatio }
      : {}),
  };
}

function makeSanitizedPayloadCacheKey(payload: Record<string, unknown>): string {
  const cloneObj = payload.clone as McVoiceCloneConfig | undefined;
  if (!cloneObj || !cloneObj.apiKey) {
    return JSON.stringify(payload);
  }
  return JSON.stringify({
    ...payload,
    clone: {
      ...cloneObj,
      apiKey: `len:${cloneObj.apiKey.length}`,
    },
  });
}

function detectClientAudioMime(buf: ArrayBuffer): "audio/wav" | "audio/mpeg" | "audio/ogg" {
  const bytes = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    return "audio/wav";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return "audio/ogg";
  }
  return "audio/mpeg";
}

async function fetchServerTtsAudio(
  seg: LanguageSpeechSegment,
  role: DualMcRole,
  rate: number,
  options: SpeakTTSOptions | undefined,
  epoch: number
): Promise<ArrayBuffer> {
  const fetchFn = transportConfig.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("fetch unavailable");
  }

  const endpoint = transportConfig.endpoint || DEFAULT_ENDPOINT;
  const customCfg =
    options?.voiceConfig ||
    activeCustomTtsScripts?.mcVoiceConfig?.[role] ||
    (role === "khanh_vy"
      ? activeCustomTtsScripts?.mcVoiceConfig?.khanhVy
      : activeCustomTtsScripts?.mcVoiceConfig?.ngocHuy);
  const clonePayload = buildClientClonePayload(customCfg?.clone);

  const baseTimeoutMs =
    transportConfig.timeoutMs !== undefined
      ? transportConfig.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const timeoutMs = clonePayload && baseTimeoutMs > 0 ? Math.max(baseTimeoutMs, 11000) : baseTimeoutMs;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  activeAbortController = controller;

  let timeoutId: any = null;
  let timedOut = false;
  if (controller && timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {}
    }, timeoutMs);
  }

  try {
    const payload: Record<string, unknown> = {
      text: seg.text,
      role,
      lang: seg.lang,
      rate,
    };
    const effectivePitch =
      options?.pitch ??
      customCfg?.pitch ??
      (seg.lang === "en" ? (role === "khanh_vy" ? "+4%" : "+2%") : undefined);
    if (effectivePitch !== undefined && effectivePitch !== null) {
      payload.pitch = effectivePitch;
    }

    const customVoiceCandidate =
      customCfg?.voiceName ??
      (customCfg?.voiceURI && /^[a-zA-Z0-9_-]+$/.test(customCfg.voiceURI) && /Neural/i.test(customCfg.voiceURI)
        ? customCfg.voiceURI
        : undefined);
    const customVoiceMatchesLang =
      !customVoiceCandidate ||
      /Multilingual/i.test(customVoiceCandidate) ||
      (seg.lang === "vi" && /^vi-/i.test(customVoiceCandidate)) ||
      (seg.lang === "en" && /^en-/i.test(customVoiceCandidate)) ||
      !/^vi-|^en-/i.test(customVoiceCandidate);
    const effectiveVoice =
      options?.voice ?? (customVoiceMatchesLang ? customVoiceCandidate : undefined);

    if (effectiveVoice) {
      payload.voice = effectiveVoice;
    }
    if (clonePayload) {
      payload.clone = clonePayload;
    }

    const payloadKey = makeSanitizedPayloadCacheKey(payload);
    const cachedBuf = clientTtsPrefetchCache.get(payloadKey);
    if (cachedBuf) {
      return cachedBuf;
    }
    const inFlight = clientTtsPrefetchInFlight.get(payloadKey);
    if (inFlight) {
      const awaitedBuf = await inFlight;
      if (epoch !== playbackEpoch) {
        throw new Error("aborted_epoch");
      }
      if (awaitedBuf) {
        return awaitedBuf;
      }
    }

    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });

    if (epoch !== playbackEpoch) {
      throw new Error("aborted_epoch");
    }

    if (!res.ok) {
      throw new Error(`server_tts_http_${res.status}`);
    }

    const buf = await res.arrayBuffer();
    if (epoch !== playbackEpoch) {
      throw new Error("aborted_epoch");
    }
    if (buf.byteLength > 0 && buf.byteLength <= 1024 * 1024) {
      if (clientTtsPrefetchCache.size >= 120) {
        const oldestKey = clientTtsPrefetchCache.keys().next().value;
        if (oldestKey) clientTtsPrefetchCache.delete(oldestKey);
      }
      clientTtsPrefetchCache.set(payloadKey, buf);
    }
    return buf;
  } catch (err: any) {
    if (timedOut) {
      throw new Error("server_tts_timeout");
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
  }
}

async function playAudioBufferWithWebAudio(
  buf: ArrayBuffer,
  text: string,
  role: DualMcRole,
  epoch: number
): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx || typeof ctx.decodeAudioData !== "function") {
    throw new Error("webaudio_unavailable");
  }
  if (ctx.state === "suspended" && typeof ctx.resume === "function") {
    let resumeTimer: any = null;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => {
          resumeTimer = setTimeout(resolve, 150);
          if (typeof resumeTimer?.unref === "function") {
            resumeTimer.unref();
          }
        }),
      ]);
    } catch {
    } finally {
      if (resumeTimer) clearTimeout(resumeTimer);
    }
  }
  if (epoch !== playbackEpoch) return false;
  if (ctx.state !== "running") {
    throw new Error(`webaudio_context_${ctx.state || "suspended"}`);
  }

  const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
  if (epoch !== playbackEpoch) return false;

  return new Promise<boolean>((resolve) => {
    const source = ctx.createBufferSource();
    const gainNode = ctx.createGain();
    source.buffer = audioBuffer;
    const initialGain = gainNode.gain.value ?? getOlympiaTtsVolume();
    gainNode.gain.setValueAtTime(initialGain, ctx.currentTime);
    activeGainNodeRef = gainNode;
    source.connect(gainNode);
    gainNode.connect(getTtsOutputDestination(ctx));

    const startedAtCtx = ctx.currentTime;
    const durationMs = (audioBuffer.duration || 0) * 1000;
    if (activeQuestionProgress && durationMs > 0) {
      activeQuestionProgress.actualDurationMs = Math.max(
        activeQuestionProgress.actualDurationMs ?? 0,
        durationMs
      );
    }
    let settled = false;
    let speakerSessionId = 0;

    const cleanup = (completed: boolean) => {
      if (settled) return;
      settled = true;
      activeAudioCleanup = null;
      activeFadeStopper = null;
      activeGainNodeRef = null;
      try {
        source.onended = null;
      } catch {}
      try {
        gainNode.disconnect();
      } catch {}
      endTtsSpeakerSession(speakerSessionId);
      resolve(completed);
    };

    activeAudioCleanup = () => {
      const wasAdvance = advanceRequested;
      advanceRequested = false;
      try {
        source.stop();
      } catch {}
      cleanup(wasAdvance);
    };

    activeFadeStopper = (fadeMs: number, maxWaitMs: number) => {
      const elapsedMs = Math.max(0, (ctx.currentTime - startedAtCtx) * 1000);
      const waitMs = computeBoundaryStopDelayMs(text, elapsedMs, durationMs, maxWaitMs);
      const fadeSec = Math.max(0.02, fadeMs / 1000);
      const stopAtCtx = ctx.currentTime + waitMs / 1000;
      try {
        gainNode.gain.setValueAtTime(gainNode.gain.value ?? 1.0, stopAtCtx);
        gainNode.gain.linearRampToValueAtTime(0.0001, stopAtCtx + fadeSec);
        source.stop(stopAtCtx + fadeSec + 0.005);
      } catch {
        try {
          source.stop();
        } catch {}
      }
      const totalDelay = waitMs + fadeMs;
      boundaryCleanupTimer = setTimeout(() => {
        boundaryCleanupTimer = null;
        cleanup(false);
      }, totalDelay + 10);
      return totalDelay;
    };

    source.onended = () => cleanup(epoch === playbackEpoch);
    speakerSessionId = beginTtsSpeakerSession(role, durationMs);
    try {
      source.start(0);
    } catch {
      cleanup(false);
    }
  });
}

async function playAudioBufferWithHtmlAudio(
  buf: ArrayBuffer,
  text: string,
  role: DualMcRole,
  epoch: number
): Promise<boolean> {
  const AudioCtor =
    typeof window !== "undefined"
      ? (window as any).Audio || (globalThis as any).Audio
      : (globalThis as any).Audio;
  const UrlApi = typeof URL !== "undefined" ? URL : (globalThis as any).URL;
  if (
    typeof AudioCtor !== "function" ||
    !UrlApi ||
    typeof UrlApi.createObjectURL !== "function" ||
    typeof Blob !== "function"
  ) {
    throw new Error("html_audio_unavailable");
  }

  const blob = new Blob([buf], { type: detectClientAudioMime(buf) });
  const objectUrl = UrlApi.createObjectURL(blob);
  const audio: HTMLAudioElement = new AudioCtor(objectUrl);
  try {
    audio.volume = getOlympiaTtsVolume();
    activeHtmlAudioRef = audio;
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === "running" && typeof ctx.createMediaElementSource === "function") {
      let mediaSource = ttsHtmlMediaSourceMap.get(audio);
      if (!mediaSource) {
        mediaSource = ctx.createMediaElementSource(audio);
        ttsHtmlMediaSourceMap.set(audio, mediaSource);
      }
      mediaSource.connect(getTtsOutputDestination(ctx));
    }
  } catch {}

  return new Promise<boolean>((resolve, reject) => {
    let settled = false;
    let speakerSessionId = 0;
    const cleanup = (completed: boolean) => {
      if (settled) return;
      settled = true;
      activeAudioCleanup = null;
      activeFadeStopper = null;
      activeHtmlAudioRef = null;
      try {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      } catch {}
      try {
        UrlApi.revokeObjectURL?.(objectUrl);
      } catch {}
      endTtsSpeakerSession(speakerSessionId);
      resolve(completed);
    };

    activeAudioCleanup = () => {
      const wasAdvance = advanceRequested;
      advanceRequested = false;
      cleanup(wasAdvance);
    };

    activeFadeStopper = (fadeMs: number, maxWaitMs: number) => {
      const elapsedMs = (audio.currentTime || 0) * 1000;
      const durationMs = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
      const waitMs =
        durationMs > 0
          ? computeBoundaryStopDelayMs(text, elapsedMs, durationMs, maxWaitMs)
          : Math.min(maxWaitMs, Math.max(30, fadeMs));
      boundaryCleanupTimer = setTimeout(() => {
        boundaryCleanupTimer = null;
        cleanup(false);
      }, waitMs);
      return waitMs;
    };

    audio.onended = () => cleanup(epoch === playbackEpoch);
    audio.onerror = () => {
      if (!settled) {
        settled = true;
        activeAudioCleanup = null;
        activeFadeStopper = null;
        activeHtmlAudioRef = null;
        try {
          UrlApi.revokeObjectURL?.(objectUrl);
        } catch {}
        endTtsSpeakerSession(speakerSessionId);
        reject(new Error("html_audio_error"));
      }
    };

    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const durMs = audio.duration * 1000;
        if (activeQuestionProgress) {
          activeQuestionProgress.actualDurationMs = Math.max(
            activeQuestionProgress.actualDurationMs ?? 0,
            durMs
          );
        }
        emitTtsLifecycleState("speaking", { durationMs: durMs });
      }
    };
    speakerSessionId = beginTtsSpeakerSession(role);
    try {
      const playRet = audio.play();
      if (playRet && typeof playRet.catch === "function") {
        playRet.catch((err: unknown) => {
          if (!settled) {
            settled = true;
            activeAudioCleanup = null;
            activeFadeStopper = null;
            activeHtmlAudioRef = null;
            try {
              UrlApi.revokeObjectURL?.(objectUrl);
            } catch {}
            endTtsSpeakerSession(speakerSessionId);
            reject(err);
          }
        });
      }
    } catch (err) {
      settled = true;
      activeAudioCleanup = null;
      activeFadeStopper = null;
      activeHtmlAudioRef = null;
      try {
        UrlApi.revokeObjectURL?.(objectUrl);
      } catch {}
      endTtsSpeakerSession(speakerSessionId);
      reject(err);
    }
  });
}

async function runServerTtsPipeline(
  segments: LanguageSpeechSegment[],
  role: DualMcRole,
  rate: number,
  options: SpeakTTSOptions | undefined,
  epoch: number
): Promise<boolean> {
  let prefetchPromise: Promise<ArrayBuffer> | null = null;
  const savedCtx = { ...activePlaybackContext };
  let blankOrdinal = 0;

  for (let i = 0; i < segments.length; i++) {
    if (epoch !== playbackEpoch) return false;
    const seg = segments[i];
    let webAudioErr: unknown = null;

    try {
      const bufPromise = prefetchPromise
        ? prefetchPromise
        : fetchServerTtsAudio(seg, role, rate, options, epoch);
      prefetchPromise = null;

      if (seg.blankCueBefore) {
        const pauseMs = seg.pauseBeforeBlankMs ?? TTS_BLANK_PAUSE_MS;
        activePlaybackSegment = savedCtx.segment;
        activePlaybackContext = { ...savedCtx };
        emitTtsLifecycleState("speaking", {
          ...savedCtx,
          durationMs: pauseMs + 2500,
        });
        emitTtsBlankCue({
          blankIndex: blankOrdinal++,
          hasMoreAfter: true,
          round: options?.round ?? savedCtx.round,
          qIdx: options?.qIdx ?? savedCtx.qIdx,
          rowIdx: options?.rowIdx ?? savedCtx.rowIdx,
        });
        const okBefore = await waitTtsBlankPauseAsync(pauseMs, epoch);
        if (!okBefore || epoch !== playbackEpoch) {
          bufPromise.catch(() => {});
          emitTtsSpeaker(null);
          return false;
        }
      }

      const buf = await bufPromise;

      if (epoch !== playbackEpoch) return false;

      // Update status to server upon successful synthesis
      if (engineStatus.mode !== "server" || engineStatus.lastFallbackReason !== null) {
        updateEngineStatus({ mode: "server", lastFallbackReason: null, serverCooldownUntil: 0 });
      }

      // Prefetch next segment while current plays
      if (i + 1 < segments.length) {
        prefetchPromise = fetchServerTtsAudio(
          segments[i + 1],
          role,
          rate,
          options,
          epoch
        ).catch((err) => {
          throw err;
        });
      }

      activePlaybackSegment = savedCtx.segment;
      activePlaybackContext = { ...savedCtx };

      let played = false;
      try {
        played = await playAudioBufferWithWebAudio(buf, seg.text, role, epoch);
      } catch (waErr) {
        webAudioErr = waErr;
        if (epoch !== playbackEpoch) return false;
        played = await playAudioBufferWithHtmlAudio(buf, seg.text, role, epoch);
      }

      if (!played || epoch !== playbackEpoch) return false;

      if (seg.blankCueAfter) {
        const hasMoreAfter = i + 1 < segments.length;
        const pauseMs = seg.pauseAfterBlankMs ?? 0;
        activePlaybackSegment = savedCtx.segment;
        activePlaybackContext = { ...savedCtx };
        if (hasMoreAfter && pauseMs > 0) {
          emitTtsLifecycleState("speaking", {
            ...savedCtx,
            durationMs: pauseMs + 2500,
          });
        }
        emitTtsBlankCue({
          blankIndex: blankOrdinal++,
          hasMoreAfter,
          round: options?.round ?? savedCtx.round,
          qIdx: options?.qIdx ?? savedCtx.qIdx,
          rowIdx: options?.rowIdx ?? savedCtx.rowIdx,
        });
        if (pauseMs > 0 && hasMoreAfter) {
          const okAfter = await waitTtsBlankPauseAsync(pauseMs, epoch);
          if (!okAfter || epoch !== playbackEpoch) {
            if (prefetchPromise) prefetchPromise.catch(() => {});
            emitTtsSpeaker(null);
            return false;
          }
        }
      } else if (i + 1 < segments.length) {
        activePlaybackSegment = savedCtx.segment;
        activePlaybackContext = { ...savedCtx };
        emitTtsLifecycleState("speaking", {
          ...savedCtx,
          durationMs: 2500,
        });
      }
    } catch (err: any) {
      prefetchPromise = null;
      if (epoch !== playbackEpoch || err?.name === "AbortError") {
        return false;
      }
      // Server failed or audio decode unavailable -> record fallback and hand remaining segments to Web Speech
      const reason = err instanceof Error ? err.message : String(err || "server_tts_failed");
      const autoplayBlocked =
        isAutoplayBlockedError(err) ||
        (isAutoplayBlockedError(webAudioErr) &&
          String((err as any)?.message || "") === "html_audio_unavailable");
      if (autoplayBlocked) {
        updateEngineStatus({
          mode: "server",
          lastFallbackReason: reason,
          serverCooldownUntil: 0,
        });
      } else {
        const cooldownMs = transportConfig.cooldownMs ?? DEFAULT_COOLDOWN_MS;
        updateEngineStatus({
          mode: "webspeech",
          lastFallbackReason: reason,
          serverCooldownUntil: Date.now() + cooldownMs,
        });
      }
      options?.onError?.(err);

      const remaining = segments.slice(i);
      return await new Promise<boolean>((resolve) => {
        speakWebSpeechSegmentsSync(remaining, role, rate, epoch, options, resolve);
      });
    }
  }

  if (epoch !== playbackEpoch) return false;
  emitTtsSpeaker(null);
  options?.onEnd?.();
  return true;
}

/**
 * Async Multi-role Olympia TTS invocation:
 * - Resolves MC role, language segments, and separated question/narration rate
 * - Attempts server TTS (`POST /api/olympia/tts`) when eligible, falling back automatically to Web Speech
 * - Emits 3D lip-sync speaker events (`__olympiaTtsSpeaker` + `olympia:tts-speaker`)
 * - Resolves `true` if spoken to completion, `false` if disabled/empty/cancelled
 */
function speakOlympiaTTSNow(
  text: string,
  options: SpeakTTSOptions | undefined,
  epoch: number
): Promise<boolean> {
  if (typeof window === "undefined" || !ttsEnabled || epoch !== playbackEpoch) {
    return Promise.resolve(false);
  }

  const segments = prepareLanguageSegments(text, options);
  if (segments.length === 0) {
    return Promise.resolve(false);
  }

  if (boundaryCleanupTimer) {
    clearTimeout(boundaryCleanupTimer);
    boundaryCleanupTimer = null;
    if (activeAudioCleanup) {
      const staleCleanup = activeAudioCleanup;
      activeAudioCleanup = null;
      try {
        staleCleanup();
      } catch {}
    }
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }
  stopRequested = false;

  const role = resolveMCRole(options);
  const totalWordCount = segments
    .map((s) => s.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  const rate = getSeasonReadingRate(options?.season, totalWordCount, {
    segment: options?.segment,
    baseRate: options?.baseRate,
    speedCategory: options?.speedCategory,
    round: options?.round,
  } as any);

  activePlaybackSegment = options?.segment ?? null;
  activePlaybackContext = {
    segment: activePlaybackSegment,
    round: options?.round,
    qIdx: options?.qIdx,
    rowIdx: options?.rowIdx,
  };
  emitTtsLifecycleState("preparing", activePlaybackContext);

  let qTrackId = 0;
  if (options?.segment === "question") {
    const estDurationMs = Math.max(800, (totalWordCount / Math.max(0.5, rate * 2.4)) * 1000);
    qTrackId = ++activeProgressTrackId;
    activeQuestionProgress = {
      round: options.round,
      rowIdx: options.rowIdx,
      text,
      startedAt: Date.now(),
      estimatedDurationMs: estDurationMs,
      completed: false,
    };
  }

  const markQuestionDoneIfCompleted = (ok: boolean): boolean => {
    if (ok && qTrackId > 0 && qTrackId === activeProgressTrackId && activeQuestionProgress) {
      activeQuestionProgress.completed = true;
    }
    return ok;
  };

  if (shouldAttemptServerTts(options)) {
    return runServerTtsPipeline(segments, role, rate, options, epoch).then(markQuestionDoneIfCompleted);
  }

  // Synchronous Web Speech path (guarantees zero microtask race in Node unit tests)
  return new Promise<boolean>((resolve) => {
    speakWebSpeechSegmentsSync(segments, role, rate, epoch, options, (ok) => {
      resolve(markQuestionDoneIfCompleted(ok));
    });
  });
}

function speakOlympiaTTSInternal(
  text: string,
  options: SpeakTTSOptions | undefined,
  trackTopLevel: boolean
): Promise<boolean> {
  const cleanText = text?.trim() || "";
  if (typeof window === "undefined" || !ttsEnabled || !cleanText) {
    return Promise.resolve(false);
  }

  // Prevent accidental duplicate/looped TTS triggers for the exact same utterance
  if (!options?.allowRepeat && trackTopLevel) {
    const dedupeRole = resolveMCRole(options);
    const dedupeNorm = cleanText.toLowerCase().replace(/\s+/g, " ");
    const dedupeWindowMs = dedupeNorm.length >= 18 ? 9000 : 3500;
    const dedupeKey = `${dedupeRole}|${dedupeNorm}`;
    const nowTs = Date.now();
    const prevTs = recentSpokenUtterances.get(dedupeKey);
    if (prevTs != null && nowTs - prevTs < dedupeWindowMs) {
      return Promise.resolve(false);
    }
    recentSpokenUtterances.set(dedupeKey, nowTs);
    if (recentSpokenUtterances.size > 60) {
      for (const [k, ts] of recentSpokenUtterances.entries()) {
        if (nowTs - ts >= 10000) recentSpokenUtterances.delete(k);
      }
    }
  }

  const trackIntroBridge = trackTopLevel && isIntroOrBridgeSegment(options?.segment);

  if (options?.queueAfterActive) {
    const prev = activePlaybackPromise;
    const queuedEpoch = playbackEpoch;
    const queuedQEpoch = queuedQuestionEpoch;
    if (trackIntroBridge) {
      pendingIntroBridgeCount++;
    }
    const queuedPromise = (async () => {
      if (prev) {
        try {
          await Promise.race([
            prev,
            new Promise<void>((resolve) => setTimeout(resolve, 24000)),
          ]);
        } catch {}
      }
      if (activeContestantPlaybackPromise) {
        try {
          await Promise.race([
            activeContestantPlaybackPromise,
            new Promise<void>((resolve) => setTimeout(resolve, 4800)),
          ]);
        } catch {}
      }
      if (queuedEpoch !== playbackEpoch || !ttsEnabled) return false;
      if (options?.segment === "question" && queuedQEpoch !== queuedQuestionEpoch) {
        return false;
      }
      return speakOlympiaTTSNow(
        text,
        { ...options, noCancel: true, queueAfterActive: false },
        queuedEpoch
      );
    })();
    if (trackTopLevel) {
      activePlaybackPromise = queuedPromise;
      void queuedPromise.finally(() => {
        if (trackIntroBridge && queuedEpoch === playbackEpoch) {
          pendingIntroBridgeCount = Math.max(0, pendingIntroBridgeCount - 1);
        }
        if (activePlaybackPromise === queuedPromise) {
          activePlaybackPromise = null;
        }
      });
    }
    return queuedPromise;
  }

  if (!options?.noCancel) {
    cancelPlaybackOnly();
  }

  const epoch = playbackEpoch;
  if (trackIntroBridge) {
    pendingIntroBridgeCount++;
  }
  const p = speakOlympiaTTSNow(text, options, epoch);
  if (trackTopLevel) {
    if (options?.noCancel && activePlaybackPromise) {
      const prev = activePlaybackPromise;
      const combined = Promise.allSettled([prev, p]).then(async () => {
        try {
          return await p;
        } catch {
          return false;
        }
      });
      activePlaybackPromise = combined;
      void p.finally(() => {
        if (trackIntroBridge && epoch === playbackEpoch) {
          pendingIntroBridgeCount = Math.max(0, pendingIntroBridgeCount - 1);
        }
      });
      void combined.finally(() => {
        if (activePlaybackPromise === combined) {
          activePlaybackPromise = null;
        }
      });
    } else {
      activePlaybackPromise = p;
      void p.finally(() => {
        if (trackIntroBridge && epoch === playbackEpoch) {
          pendingIntroBridgeCount = Math.max(0, pendingIntroBridgeCount - 1);
        }
        if (activePlaybackPromise === p) {
          activePlaybackPromise = null;
        }
      });
    }
  }
  return p;
}

/**
 * Async Multi-role Olympia TTS invocation:
 * - Resolves MC role, language segments, and separated question/narration rate
 * - Attempts server TTS (`POST /api/olympia/tts`) when eligible, falling back automatically to Web Speech
 * - Emits 3D lip-sync speaker events (`__olympiaTtsSpeaker` + `olympia:tts-speaker`)
 * - Resolves `true` if spoken to completion, `false` if disabled/empty/cancelled
 */
export function speakOlympiaTTSAsync(
  text: string,
  options?: SpeakTTSOptions
): Promise<boolean> {
  return speakOlympiaTTSInternal(text, options, true);
}

/**
 * Smart Multi-role Olympia TTS invocation (fire-and-forget wrapper over `speakOlympiaTTSAsync`).
 */
export function speakOlympiaTTS(text: string, options?: SpeakTTSOptions): void {
  void speakOlympiaTTSAsync(text, options);
}

export function speakSmartQuestion(
  questionText: string,
  options?: SpeakTTSOptions
): void {
  const shouldQueue = options?.queueAfterActive ?? hasPendingIntroOrBridgeSpeech();
  emitTtsLifecycleState("preparing", {
    segment: "question",
    round: options?.round,
    qIdx: options?.qIdx,
    rowIdx: options?.rowIdx,
  });
  speakOlympiaTTS(questionText, {
    ...options,
    segment: "question",
    queueAfterActive: shouldQueue,
  });
}

export function prefetchOlympiaTtsAudio(
  text: string,
  options?: SpeakTTSOptions
): void {
  if (typeof window === "undefined" || !ttsEnabled || !text?.trim()) return;
  if (!shouldAttemptServerTts(options)) return;
  const fetchFn = transportConfig.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") return;
  const endpoint = transportConfig.endpoint || DEFAULT_ENDPOINT;

  const segments = prepareLanguageSegments(text, options);
  if (segments.length === 0) return;

  const role = resolveMCRole(options);
  const totalWordCount = segments
    .map((s) => s.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  const rate = getSeasonReadingRate(options?.season, totalWordCount, {
    segment: options?.segment ?? "question",
    baseRate: options?.baseRate,
    speedCategory: options?.speedCategory,
    round: options?.round,
  } as any);

  const customCfg =
    options?.voiceConfig ||
    activeCustomTtsScripts?.mcVoiceConfig?.[role] ||
    (role === "khanh_vy"
      ? activeCustomTtsScripts?.mcVoiceConfig?.khanhVy
      : activeCustomTtsScripts?.mcVoiceConfig?.ngocHuy);
  const effectivePitch = options?.pitch ?? customCfg?.pitch;
  const effectiveVoice =
    options?.voice ??
    customCfg?.voiceName ??
    (customCfg?.voiceURI && /^[a-zA-Z0-9_-]+$/.test(customCfg.voiceURI) && /Neural/i.test(customCfg.voiceURI)
      ? customCfg.voiceURI
      : undefined);

  for (const seg of segments) {
    const clonePayload = buildClientClonePayload(customCfg?.clone);
    const payload: Record<string, unknown> = {
      text: seg.text,
      role,
      lang: seg.lang,
      rate,
    };
    if (effectivePitch !== undefined && effectivePitch !== null) {
      payload.pitch = effectivePitch;
    }
    if (effectiveVoice) {
      payload.voice = effectiveVoice;
    }
    if (clonePayload) {
      payload.clone = clonePayload;
    }
    const payloadKey = makeSanitizedPayloadCacheKey(payload);
    if (clientTtsPrefetchCache.has(payloadKey) || clientTtsPrefetchInFlight.has(payloadKey)) {
      continue;
    }
    const p = fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        if (clientTtsPrefetchCache.size >= 120) {
          const oldestKey = clientTtsPrefetchCache.keys().next().value;
          if (oldestKey) clientTtsPrefetchCache.delete(oldestKey);
        }
        clientTtsPrefetchCache.set(payloadKey, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        clientTtsPrefetchInFlight.delete(payloadKey);
      });
    clientTtsPrefetchInFlight.set(payloadKey, p);
  }
}

/**
 * Plays a sequence of DualMcScriptSegments in order with pauses between segments.
 */
export function speakDualMcScriptAsync(
  segments: DualMcScriptSegment[],
  options?: DualMcSpeakOptions
): Promise<boolean> {
  if (typeof window === "undefined" || !ttsEnabled || !segments || segments.length === 0) {
    return Promise.resolve(false);
  }

  const queueAfter = Boolean(options?.queueAfterActive);
  const noCancel = Boolean(options?.noCancel) || queueAfter;
  const prevPlayback = queueAfter ? activePlaybackPromise : null;
  const hasIntroBridgeSeg = segments.some((s) =>
    isIntroOrBridgeSegment(mapDualMcKindToSegment(s.kind))
  );

  if (!noCancel) {
    cancelPlaybackOnly();
  }

  const epoch = playbackEpoch;
  if (hasIntroBridgeSeg) {
    pendingIntroBridgeCount++;
  }

  const scriptPromise = (async () => {
    if (prevPlayback) {
      try {
        await Promise.race([
          prevPlayback,
          new Promise<void>((resolve) => setTimeout(resolve, 24000)),
        ]);
      } catch {}
      if (epoch !== playbackEpoch || !ttsEnabled) return false;
    }
    if (queueAfter && activeContestantPlaybackPromise) {
      try {
        await Promise.race([
          activeContestantPlaybackPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 4800)),
        ]);
      } catch {}
      if (epoch !== playbackEpoch || !ttsEnabled) return false;
    }

    for (let i = 0; i < segments.length; i++) {
      if (epoch !== playbackEpoch || !ttsEnabled) return false;
      const seg = segments[i];
      options?.onSegmentStart?.(seg, i);

      const ttsSegment = mapDualMcKindToSegment(seg.kind);

      // Prefetch next Dual-MC segment in parallel so alternating MCs respond with 0ms gap
      if (i + 1 < segments.length) {
        const nextSeg = segments[i + 1];
        prefetchOlympiaTtsAudio(nextSeg.text, {
          role: nextSeg.role,
          segment: mapDualMcKindToSegment(nextSeg.kind),
          seatId: nextSeg.seatId,
          lang: nextSeg.lang ?? "auto",
          season: options?.season,
          baseRate: options?.baseRate,
          preferServer: options?.preferServer,
          engine: options?.engine,
        });
      }

      const completed = await speakOlympiaTTSInternal(
        seg.text,
        {
          role: seg.role,
          segment: ttsSegment,
          seatId: seg.seatId,
          lang: seg.lang ?? "auto",
          season: options?.season,
          baseRate: options?.baseRate,
          preferServer: options?.preferServer,
          engine: options?.engine,
          noCancel: true,
        },
        false
      );

      if (!completed || epoch !== playbackEpoch) return false;

      const pauseMs = seg.pauseAfterMs ?? 0;
      if (pauseMs > 0 && i < segments.length - 1) {
        const pauseOk = await new Promise<boolean>((resolve) => {
          clearActivePauseTimer();
          activePauseResolver = resolve;
          activePauseTimer = setTimeout(() => {
            activePauseTimer = null;
            const r = activePauseResolver;
            activePauseResolver = null;
            r?.(epoch === playbackEpoch);
          }, pauseMs);
        });
        if (!pauseOk || epoch !== playbackEpoch) return false;
      }
    }

    if (epoch !== playbackEpoch) return false;
    options?.onEnd?.();
    return true;
  })();

  if (noCancel && !queueAfter && activePlaybackPromise) {
    const prev = activePlaybackPromise;
    const combined = Promise.allSettled([prev, scriptPromise]).then(async () => {
      try {
        return await scriptPromise;
      } catch {
        return false;
      }
    });
    activePlaybackPromise = combined;
    void scriptPromise.finally(() => {
      if (hasIntroBridgeSeg && epoch === playbackEpoch) {
        pendingIntroBridgeCount = Math.max(0, pendingIntroBridgeCount - 1);
      }
    });
    void combined.finally(() => {
      if (activePlaybackPromise === combined) {
        activePlaybackPromise = null;
      }
    });
  } else {
    activePlaybackPromise = scriptPromise;
    void scriptPromise.finally(() => {
      if (hasIntroBridgeSeg && epoch === playbackEpoch) {
        pendingIntroBridgeCount = Math.max(0, pendingIntroBridgeCount - 1);
      }
      if (activePlaybackPromise === scriptPromise) {
        activePlaybackPromise = null;
      }
    });
  }

  return scriptPromise;
}

export function speakDualMcScript(
  segments: DualMcScriptSegment[],
  options?: DualMcSpeakOptions
): void {
  void speakDualMcScriptAsync(segments, options);
}

// ============================================================================
// 5. Results, Round Intros & Legacy Aliases
// ============================================================================

export interface GradingCalloutResult {
  text: string;
  role: DualMcRole;
}

export function generateGradingCallout(
  isCorrect: boolean,
  answer?: string,
  options?: SpeakTTSOptions,
  rng: () => number = Math.random
): GradingCalloutResult {
  const custom = activeCustomTtsScripts;
  const isKhoiDong = options?.round === "khoiDong";
  const cleanAnswer = answer
    ? (isKhoiDong ? formatFullOlympiaAnswer(answer) : summarizeOlympiaAnswer(answer)) || answer.trim()
    : "";
  const resolvedRole = resolveMCRole({ ...options, segment: "result" });

  if (isCorrect) {
    if (options?.deterministic) {
      return { text: "Chính xác!", role: resolvedRole };
    }

    const defaultTemplates: Array<{ role: DualMcRole; text: string }> = [
      { role: "khanh_vy", text: "Chính xác! Thêm 10 điểm!" },
      { role: "ngoc_huy", text: "Rất chuẩn xác!" },
      { role: "khanh_vy", text: "Câu trả lời hoàn toàn chính xác!" },
      ...(cleanAnswer
        ? [
            { role: "ngoc_huy" as DualMcRole, text: "{dapAnDung}? Vâng, hoàn toàn chính xác!" },
            { role: "khanh_vy" as DualMcRole, text: "{dapAnDung}! Đúng rồi!" },
            { role: "ngoc_huy" as DualMcRole, text: "{dapAnDung} chính là câu trả lời chính xác!" },
          ]
        : []),
    ];

    let pickedText: string;
    let pickedRole = resolvedRole;

    if (custom?.correctResponses && custom.correctResponses.length > 0) {
      const idx = Math.floor(clamp(rng(), 0, 0.999999) * custom.correctResponses.length);
      pickedText = custom.correctResponses[idx];
      if (options?.role && (options.role === "khanh_vy" || options.role === "ngoc_huy")) {
        pickedRole = options.role;
      }
    } else {
      const idx = Math.floor(clamp(rng(), 0, 0.999999) * defaultTemplates.length);
      pickedText = defaultTemplates[idx].text;
      pickedRole = (options?.role as DualMcRole) || resolvedRole;
    }

    if (options?.role && (options.role === "khanh_vy" || options.role === "ngoc_huy")) {
      pickedRole = options.role;
    }

    const text = interpolateTemplate(pickedText, {
      dapAnDung: cleanAnswer,
      ...options?.vars,
    });

    return { text, role: pickedRole };
  } else {
    // WRONG ANSWER — STRICT PRINCIPLE: MUST ALWAYS ANNOUNCE THE CORRECT ANSWER
    if (options?.deterministic) {
      const defaultText = cleanAnswer
        ? `Đáp án chính xác là: ${cleanAnswer}`
        : "Chưa đúng rồi, rất tiếc.";
      return { text: defaultText, role: resolvedRole };
    }

    const defaultWrongTemplates: Array<{ role: DualMcRole; text: string }> = [
      { role: "ngoc_huy", text: "{dapAnDung} mới là đáp án chính xác, rất tiếc!" },
      { role: "khanh_vy", text: "Rất tiếc, câu trả lời đúng phải là {dapAnDung}." },
      { role: "ngoc_huy", text: "Chưa đúng rồi, đáp án là {dapAnDung}." },
      { role: "khanh_vy", text: "Không phải, phải là {dapAnDung}." },
    ];

    let pickedText: string;
    let pickedRole = resolvedRole;

    if (custom?.wrongResponses && custom.wrongResponses.length > 0) {
      const idx = Math.floor(clamp(rng(), 0, 0.999999) * custom.wrongResponses.length);
      pickedText = custom.wrongResponses[idx];
      if (options?.role && (options.role === "khanh_vy" || options.role === "ngoc_huy")) {
        pickedRole = options.role;
      }
    } else {
      const idx = Math.floor(clamp(rng(), 0, 0.999999) * defaultWrongTemplates.length);
      pickedText = defaultWrongTemplates[idx].text;
      pickedRole = (options?.role as DualMcRole) || resolvedRole;
    }

    if (options?.role && (options.role === "khanh_vy" || options.role === "ngoc_huy")) {
      pickedRole = options.role;
    }

    const finalAnswer = cleanAnswer || "đáp án chính xác của chương trình";
    let text = interpolateTemplate(pickedText, {
      dapAnDung: finalAnswer,
      ...options?.vars,
    });

    // Defensive guarantee: If custom template omitted {dapAnDung}, append it
    if (!pickedText.includes("{dapAnDung}") && cleanAnswer) {
      text = `${text.replace(/[\.\!]+$/, "")}. Đáp án là ${cleanAnswer}.`;
    }

    return { text, role: pickedRole };
  }
}

/**
 * Vocalize Result Confirmation or Summarized Answer:
 * - Uses resolveMCRole({ ...options, segment: "result" }) across ALL rounds
 */
export function speakOlympiaResult(
  isCorrect: boolean,
  answer?: string,
  options?: SpeakTTSOptions
): void {
  if (!ttsEnabled || typeof window === "undefined") return;

  // O13-O22 Khởi Động runs on a tight 30s/60s/90s clock: keep MC verdicts ultra-crisp & deterministic (0ms prefetch match)!
  const isRapidKdSeason =
    options?.round === "khoiDong" &&
    /^(?:O13-21|O1[3-9]|O2[0-2])$/i.test(String(options?.season || ""));
  if (isRapidKdSeason) {
    const role = resolveMCRole({ ...options, segment: "result" });
    const crispAnswer = answer ? formatFullOlympiaAnswer(answer) : "";
    const crispText = isCorrect
      ? "Đúng!"
      : crispAnswer
      ? `Đáp án: ${crispAnswer}`
      : "Sai!";
    speakOlympiaTTS(crispText, {
      ...options,
      segment: "result",
      role,
      speedCategory: "question",
    });
    return;
  }

  const { text, role } = generateGradingCallout(isCorrect, answer, options);
  speakOlympiaTTS(text, {
    ...options,
    segment: "result",
    role,
  });
}

export const announceResultTTS = (
  type: "correct" | "answer",
  answer?: string,
  options?: SpeakTTSOptions
) => {
  speakOlympiaResult(type === "correct", answer, options);
};

export const ROUND_INTRO_LINES: Record<string, { role: MCRole; text: string }> = {
  khoiDong: {
    role: "ngoc_huy",
    text: "Và ngay bây giờ, chúng ta sẽ cùng bước vào phần thi đầu tiên mang tên Khởi Động!",
  },
  khoiDongSolo: {
    role: "ngoc_huy",
    text: "Và ngay bây giờ, chúng ta sẽ cùng bước vào phần thi đầu tiên mang tên Khởi Động! Người đầu tiên bước vào lượt thi cá nhân là bạn {tenThiSinh} đến từ trường {tenTruong}. Bạn sẽ có 6 câu hỏi để ghi những điểm số đầu tiên. Chúc bạn thật tự tin, bình tĩnh và có một màn khởi động thành công rực rỡ!",
  },
  khoiDongShared: {
    role: "ngoc_huy",
    text: "Và bây giờ là lượt thi Khởi Động chung! Các bạn thí sinh hãy chuẩn bị sẵn sàng tay trên bàn phím chuông, chúc cả 4 bạn sẽ có một màn khởi động thật suôn sẻ, bứt phá và giành được thật nhiều điểm số!",
  },
  vcnv: {
    role: "khanh_vy",
    text: "Chào mừng quý vị và các bạn đến với phần thi thứ hai: Vượt chướng ngại vật!",
  },
  tangToc: {
    role: "ngoc_huy",
    text: "Cơ hội nâng cao điểm số rất lớn đang chờ đón 4 thí sinh ở phần thi thứ ba: Tăng tốc!",
  },
  veDich: {
    role: "khanh_vy",
    text: "Và phần thi quyết định: Về đích!",
  },
  cauHoiPhu: {
    role: "ngoc_huy",
    text: "Do có sự bằng điểm ở vị trí phân định, chúng ta sẽ bước vào phần thi Câu hỏi phụ!",
  },
};

export function speakRoundIntroTTS(round: string, options?: SpeakTTSOptions): Promise<boolean> {
  let targetKey = round;
  if (round === "khoiDong") {
    if (options?.segKind === "shared") {
      targetKey = "khoiDongShared";
    } else if (options?.segKind === "solo" || options?.seatId !== undefined) {
      targetKey = "khoiDongSolo";
    }
  } else if (round === "vcnv") {
    targetKey = "vuotChuongNgaiVat";
  }

  const customIntro =
    activeCustomTtsScripts?.roundIntros?.[targetKey] ||
    activeCustomTtsScripts?.roundIntros?.[round];
  const intro = ROUND_INTRO_LINES[targetKey] || ROUND_INTRO_LINES[round];
  if (!customIntro && !intro) return Promise.resolve(false);

  const vcnvDefaultWithKeyword =
    round === "vcnv" && !customIntro && options?.vars?.soChuCai
      ? "Chào mừng quý vị và các bạn đến với phần thi thứ hai: Vượt chướng ngại vật! Hôm nay, các thí sinh phải vượt qua một Chướng ngại vật với độ dài {soChuCai} {donViTuKhoa}. Chúc các bạn thi đấu thật tập trung và bản lĩnh!"
      : undefined;

  let tangTocRuleAwareIntro: string | undefined;
  if (round === "tangToc" && !customIntro) {
    const timersMs =
      options?.tangTocTimers && options.tangTocTimers.length > 0
        ? options.tangTocTimers
        : options?.rulesetId && RULESETS[options.rulesetId]
        ? RULESETS[options.rulesetId].tangToc.timers
        : undefined;
    const nSeats = Math.max(2, Math.min(8, options?.seatCount ?? 4));
    const tiers = tangTocTierPoints(nSeats);
    const maxPtsStr = tiers.length > 1
      ? `${tiers.slice(0, -1).join(", ")} và ${tiers[tiers.length - 1]}`
      : String(tiers[0] ?? 40);
    if (timersMs && timersMs.length > 0) {
      const secs = timersMs.map((ms) => Math.round(ms / 1000));
      const allEqual = secs.every((s) => s === secs[0]);
      if (allEqual) {
        tangTocRuleAwareIntro = `Cơ hội nâng cao điểm số và tạo ra bước ngoặt đang chờ đón ${nSeats} thí sinh ở phần thi thứ ba: Tăng tốc! Có ${secs.length} câu hỏi, mỗi câu hỏi các bạn có ${secs[0]} giây suy nghĩ để giành lấy số điểm ${maxPtsStr} điểm theo thứ tự trả lời đúng nhanh nhất!`;
      } else {
        const timerStr =
          secs.length > 1
            ? `${secs.slice(0, -1).join(", ")} và ${secs[secs.length - 1]}`
            : String(secs[0]);
        tangTocRuleAwareIntro = `Cơ hội nâng cao điểm số và tạo ra bước ngoặt đang chờ đón ${nSeats} thí sinh ở phần thi thứ ba: Tăng tốc! Có ${secs.length} câu hỏi với thời gian suy nghĩ lần lượt là ${timerStr} giây. Hãy tận dụng tối đa từng phần trăm giây để giành lấy số điểm tối đa ${maxPtsStr} điểm!`;
      }
    }
  }

  let text = customIntro || vcnvDefaultWithKeyword || tangTocRuleAwareIntro || intro.text;
  const mergedVars =
    round === "vcnv"
      ? {
          donViTuKhoa: "chữ cái",
          ...(options?.vars || {}),
        }
      : options?.vars;
  if (mergedVars) {
    text = interpolateTemplate(text, mergedVars);
  }
  const role = options?.role || intro?.role || "khanh_vy";
  return speakOlympiaTTSAsync(text, {
    ...options,
    role,
    segment: "round_intro",
    round: targetKey,
  });
}

// Backward compatibility with legacy speakTTS
export function speakTTS(text: string, onEnd?: () => void): void {
  speakOlympiaTTS(text, { onEnd, segment: "round_intro" });
}

// ============================================================================
// 6. R2 + R6 + R8 Ceremonial, Intro, Summary & Modular Award Tier Scripts
// ============================================================================

const ROUND_VI_LABELS: Record<string, string> = {
  khoiDong: "Khởi Động",
  vcnv: "Vượt Chướng Ngại Vật",
  tangToc: "Tăng Tốc",
  veDich: "Về Đích",
  cauHoiPhu: "Câu Hỏi Phụ",
};

function joinVietnameseNamesWithVa(names: string[]): string {
  const clean = names.map((n) => getContestantSpokenName(n)).filter(Boolean);
  if (clean.length === 0) return "";
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} và ${clean[1]}`;
  return `${clean.slice(0, -1).join(", ")} và ${clean[clean.length - 1]}`;
}

export interface ParsedCompetitionContext {
  raw: string;
  isSandbox: boolean;
  teamCount: number | null;
  competitionName: string;
  isGenericOlympia: boolean;
}

export function parseCompetitionContextForTTS(
  name?: string | null,
  seatCount?: number
): ParsedCompetitionContext {
  let s = (name || "").trim();
  const isSandbox = /(?:\[\s*sandbox\s*\]|\bsandbox\b)/i.test(s);
  const teamMatch = s.match(
    /\(\s*(\d+)\s*đội(?:\s*chơi)?\s*\)|(?<![\p{L}\p{N}])(\d+)\s*đội(?:\s*chơi)?(?![\p{L}\p{N}])/iu
  );
  const parsedTeams = teamMatch ? Number(teamMatch[1] || teamMatch[2]) : NaN;
  const validSeatCount =
    typeof seatCount === "number" && Number.isFinite(seatCount) && seatCount > 0
      ? Math.round(seatCount)
      : null;
  const teamCount =
    Number.isFinite(parsedTeams) && parsedTeams > 0 ? parsedTeams : validSeatCount;

  s = s
    .replace(/\[\s*sandbox\s*\]\s*[-:–—]?\s*/gi, "")
    .replace(/^sandbox\s*[:\-–—]?\s+/i, "")
    .replace(/\(\s*\d+\s*đội(?:\s*chơi)?\s*\)/giu, "")
    .trim();
  const competitionName = formatCompetitionNameForTTS(s);
  const normalizedLower = competitionName.toLowerCase();
  const isGenericOlympia =
    !competitionName ||
    /^(?:chương trình\s+)?đường lên đỉnh olympia(?:\s+o?\d{2}(?:-\d{2})?(?:\s+cổ\s+điển)?)?$/i.test(
      normalizedLower
    ) ||
    /^olympia(?:\s+o?\d{2}(?:-\d{2})?)?$/i.test(normalizedLower);

  return {
    raw: (name || "").trim(),
    isSandbox,
    teamCount,
    competitionName,
    isGenericOlympia,
  };
}

/**
 * Script 1: Short lobby greeting after opening a room.
 */
export function buildLobbyGreetingScript(options?: {
  roomName?: string;
  seatCount?: number;
  variantIdx?: number;
}): DualMcScriptSegment[] {
  const ctx = parseCompetitionContextForTTS(options?.roomName, options?.seatCount);
  const cleanRoom = ctx.competitionName;
  const variant = Math.abs(options?.variantIdx ?? 0) % 3;

  if (activeCustomTtsScripts?.lobbyGreeting && activeCustomTtsScripts.lobbyGreeting.length > 0) {
    const list = activeCustomTtsScripts.lobbyGreeting;
    const text = interpolateTemplate(list[variant % list.length], {
      roomName: cleanRoom || (ctx.isSandbox ? "Sandbox" : ""),
      tenPhong: cleanRoom || (ctx.isSandbox ? "Sandbox" : ""),
    });
    return [
      {
        role: "khanh_vy",
        kind: "greeting",
        pauseAfterMs: 250,
        text,
      },
    ];
  }

  if (variant === 1) {
    return [
      {
        role: "ngoc_huy",
        kind: "greeting",
        pauseAfterMs: 250,
        text: "Xin chào các nhà leo núi! Phòng thi đã sẵn sàng mở cửa chào đón tất cả các bạn.",
      },
      {
        role: "khanh_vy",
        kind: "narration",
        pauseAfterMs: 0,
        text: "Hãy chuẩn bị tinh thần thật thoải mái, kiểm tra thiết bị và sẵn sàng chinh phục đỉnh cao Olympia!",
      },
    ];
  }

  if (variant === 2) {
    const matchDesc = ctx.isSandbox
      ? `cuộc thi Sandbox${ctx.isGenericOlympia ? " Đường lên đỉnh Olympia" : ` ${cleanRoom}`}${ctx.teamCount ? ` với ${ctx.teamCount} đội chơi` : ""}`
      : cleanRoom && !ctx.isGenericOlympia
        ? `trận đấu ${cleanRoom}`
        : "Đường lên đỉnh Olympia";
    return [
      {
        role: "khanh_vy",
        kind: "greeting",
        pauseAfterMs: 220,
        text:
          ctx.isSandbox || (cleanRoom && !ctx.isGenericOlympia)
            ? `Sảnh chờ ${matchDesc} đang nóng lên từng giây!`
            : "Không khí tại sảnh chờ Đường lên đỉnh Olympia đang nóng lên từng giây!",
      },
      {
        role: "ngoc_huy",
        kind: "hype",
        pauseAfterMs: 0,
        text: "Các bạn hãy ổn định vị trí, chỉ ít phút nữa thôi cuộc hành trình sẽ chính thức bắt đầu!",
      },
    ];
  }

  const lobbyGreetingText = ctx.isSandbox
    ? `Chào mừng các bạn đã có mặt tại sảnh chờ cuộc thi Sandbox${ctx.isGenericOlympia ? " Đường lên đỉnh Olympia" : ` ${cleanRoom}`}${ctx.teamCount ? ` với sự tham gia của ${ctx.teamCount} đội chơi` : ""}!`
    : cleanRoom && !ctx.isGenericOlympia
      ? `Chào mừng các bạn đã có mặt tại sảnh chờ trận đấu ${cleanRoom}!`
      : "Chào mừng các bạn đã có mặt tại sảnh chờ Đường lên đỉnh Olympia!";

  return [
    {
      role: "khanh_vy",
      kind: "greeting",
      pauseAfterMs: 250,
      text: lobbyGreetingText,
    },
    {
      role: "ngoc_huy",
      kind: "narration",
      pauseAfterMs: 0,
      text: "Các thí sinh hãy kiểm tra lại tên trường, vị trí bục thi đấu và kết nối của mình trước khi chúng ta bắt đầu nhé!",
    },
  ];
}

/**
 * Normalizes competition/room name for natural Vietnamese broadcast TTS pronunciation.
 * E.g. "Cuộc thi Tuần 3 - Tháng 1 - Quý 1" -> "Tuần 3, Tháng 1, Quý 1"
 * Strips awkward redundant prefixes, expands Roman numerals, and replaces dashes with natural pauses.
 */
export function formatCompetitionNameForTTS(name?: string | null): string {
  if (!name) return "";
  let s = name.trim();
  // Strip redundant leading words and bracket wrappers that cause awkward phrasing
  s = s.replace(/\[\s*([^\]]+)\s*\]/g, "$1");
  s = s.replace(/^(cuộc\s+thi|trận\s+đấu|trận|phòng)\s+/i, "");
  // Normalize Roman numerals commonly used in Olympia match naming
  s = s.replace(/\bQuý\s+IV\b/gi, "Quý 4")
       .replace(/\bQuý\s+III\b/gi, "Quý 3")
       .replace(/\bQuý\s+II\b/gi, "Quý 2")
       .replace(/\bQuý\s+I\b/gi, "Quý 1")
       .replace(/\bTháng\s+IV\b/gi, "Tháng 4")
       .replace(/\bTháng\s+III\b/gi, "Tháng 3")
       .replace(/\bTháng\s+II\b/gi, "Tháng 2")
       .replace(/\bTháng\s+I\b/gi, "Tháng 1")
       .replace(/\bTuần\s+IV\b/gi, "Tuần 4")
       .replace(/\bTuần\s+III\b/gi, "Tuần 3")
       .replace(/\bTuần\s+II\b/gi, "Tuần 2")
       .replace(/\bTuần\s+I\b/gi, "Tuần 1");
  // Replace dashes with natural pauses
  s = s.replace(/[-–—]/g, ", ");
  s = s.replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").trim();
  // Remove trailing commas
  s = s.replace(/,\s*$/, "");
  return s;
}

/**
 * Script 2: Official dual-MC opening ceremony with context-aware phrasing
 * (Sandbox / official weekly-monthly-final match / custom room / participant count).
 */
export function buildOpeningDuoScript(options?: {
  roomName?: string;
  seatCount?: number;
  variantIdx?: number;
}): DualMcScriptSegment[] {
  const ctx = parseCompetitionContextForTTS(options?.roomName, options?.seatCount);
  const trimmed = ctx.competitionName;
  const variant = Math.abs(options?.variantIdx ?? 0) % 2;

  if (activeCustomTtsScripts?.openingDuo) {
    const fallbackLabel = ctx.isSandbox
      ? `Sandbox${ctx.teamCount ? ` (${ctx.teamCount} đội chơi)` : ""}`
      : trimmed;
    return [
      {
        role: "khanh_vy",
        kind: "greeting",
        pauseAfterMs: 300,
        text: interpolateTemplate(activeCustomTtsScripts.openingDuo.khanhVy, {
          roomName: fallbackLabel,
          tenPhong: fallbackLabel,
        }),
      },
      {
        role: "ngoc_huy",
        kind: "hype",
        pauseAfterMs: 320,
        text: interpolateTemplate(activeCustomTtsScripts.openingDuo.ngocHuy, {
          roomName: fallbackLabel,
          tenPhong: fallbackLabel,
        }),
      },
    ];
  }

  const teamClause = ctx.teamCount ? ` với sự tham gia của ${ctx.teamCount} đội chơi` : "";
  const guestClause = ctx.teamCount ? ` với sự góp mặt của ${ctx.teamCount} đội chơi` : "";
  const participantRef = ctx.teamCount ? `${ctx.teamCount} đội chơi` : "các nhà leo núi";

  let khanhVyText: string;
  if (ctx.isSandbox) {
    if (ctx.isGenericOlympia) {
      khanhVyText =
        variant === 1
          ? `Xin nồng nhiệt chào đón quý vị khán giả và các bạn đã đến với cuộc thi Sandbox trên đấu trường Đường lên đỉnh Olympia${guestClause}!`
          : `Chào mừng quý vị khán giả và các bạn đã đến với cuộc thi Sandbox của chương trình Đường lên đỉnh Olympia${teamClause}!`;
    } else {
      khanhVyText =
        variant === 1
          ? `Xin nồng nhiệt chào đón quý vị khán giả và các bạn đã đến với cuộc thi Sandbox ${trimmed}${guestClause}!`
          : `Chào mừng quý vị khán giả và các bạn đã đến với cuộc thi Sandbox ${trimmed}${teamClause}!`;
    }
  } else if (trimmed && !ctx.isGenericOlympia) {
    khanhVyText =
      variant === 1
        ? `Xin kính chào quý vị khán giả và các bạn học sinh thân mến đang theo dõi trận đấu ${trimmed} của chương trình Đường lên đỉnh Olympia${teamClause}!`
        : `Khánh Vy xin nồng nhiệt chào đón quý vị khán giả và các bạn học sinh đã đến với trận đấu ${trimmed} của chương trình Đường lên đỉnh Olympia${teamClause}!`;
  } else {
    khanhVyText =
      variant === 1
        ? `Xin kính chào quý vị khán giả và các bạn học sinh thân mến đang theo dõi chương trình Đường lên đỉnh Olympia${teamClause || " ngày hôm nay"}!`
        : `Khánh Vy xin nồng nhiệt chào đón quý vị khán giả và các bạn học sinh đã đến với chương trình Đường lên đỉnh Olympia${teamClause || " ngày hôm nay"}!`;
  }

  if (variant === 1) {
    return [
      {
        role: "khanh_vy",
        kind: "greeting",
        pauseAfterMs: 300,
        text: khanhVyText,
      },
      {
        role: "ngoc_huy",
        kind: "hype",
        pauseAfterMs: 320,
        text: `Ngọc Huy cùng Khánh Vy rất hân hạnh được đồng hành cùng ${participantRef} trong hành trình chinh phục tri thức đầy hào hứng này! Ngay sau đây, chúng ta hãy cùng chào đón sự xuất hiện của các thí sinh ngày hôm nay!`,
      },
    ];
  }

  return [
    {
      role: "khanh_vy",
      kind: "greeting",
      pauseAfterMs: 320,
      text: khanhVyText,
    },
    {
      role: "ngoc_huy",
      kind: "hype",
      pauseAfterMs: 350,
      text: `Và Ngọc Huy cũng rất vui được đồng hành cùng ${participantRef} trong cuộc tranh tài đầy trí tuệ và kịch tính hôm nay! Ngay bây giờ, xin mời chúng ta cùng chào đón sự xuất hiện của các nhà leo núi xuất sắc!`,
    },
  ];
}

function normalizeIntroSeats(seats: ContestantScriptInput[]): ContestantScriptInput[] {
  const filtered = (seats || []).filter(
    (s) => s && (s.name?.trim() || s.approved !== false) && s.approved !== false
  );
  return filtered.slice(0, 8);
}

/**
 * Formats one contestant's introduction line:
 * - "Ở vị trí số X là bạn Y, đến từ <tên trường>."
 * - Omits ", đến từ ..." if school is empty
 * - Prefixes "Và " for the final contestant when >= 2 contestants
 */
export function formatContestantIntroLine(
  seat: ContestantScriptInput,
  index: number,
  total: number
): string {
  const seatNumber = Number.isFinite(seat.id) ? seat.id + 1 : index + 1;
  const spokenName = getContestantSpokenName(seat.name) || `Thí sinh số ${seatNumber}`;
  const school = (seat.school || "").trim();
  const isLast = index === total - 1 && total >= 2;

  if (activeCustomTtsScripts?.contestantIntroPattern) {
    const prefix = isLast ? "Và " : "";
    const line = interpolateTemplate(activeCustomTtsScripts.contestantIntroPattern, {
      viTri: seatNumber,
      soGhe: seatNumber,
      tenThiSinh: spokenName,
      tenTruong: school ? normalizeVietnameseTTS(school) : "",
    });
    return `${prefix}${line}`.trim();
  }

  const prefix = isLast ? "Và ở vị trí số" : "Ở vị trí số";
  const schoolClause = school ? `, đến từ ${normalizeVietnameseTTS(school)}` : "";
  return `${prefix} ${seatNumber} là bạn ${spokenName}${schoolClause}.`;
}

/**
 * Optional pre-entrance opening bridge introducing the contestants arriving on stage.
 * Preserves `buildContestantIntroStepSegment(seats, 0)` intact.
 */
export function buildEntranceOpeningBridge(
  seats: ContestantScriptInput[]
): DualMcScriptSegment | null {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) return null;
  return {
    role: "ngoc_huy",
    kind: "breather",
    pauseAfterMs: 220,
    text: `Xin mời ${active.length} nhà leo núi cùng tiến vào sân khấu và giới thiệu đôi nét về bản thân mình!`,
  };
}

/**
 * 3D-stepped per-seat introduction segment (`pauseAfterMs: 0`).
 */
export function buildContestantIntroStepSegment(
  seats: ContestantScriptInput[],
  seatIdx: number
): DualMcScriptSegment | null {
  const active = normalizeIntroSeats(seats);
  if (seatIdx < 0 || seatIdx >= active.length) return null;
  const seat = active[seatIdx];
  return {
    role: seatIdx % 2 === 0 ? "khanh_vy" : "ngoc_huy",
    kind: "contestant_intro",
    seatId: seat.id,
    pauseAfterMs: 0,
    text: formatContestantIntroLine(seat, seatIdx, active.length),
  };
}

/**
 * Script 4: 1-2 natural breather/interaction lines AFTER contestant intro,
 * BEFORE "Các bạn đã sẵn sàng chưa?", then smoothly transitioning to Round 1.
 */
export function buildPostIntroBreatherScript(options: {
  seatCount: number;
  firstRound?: string;
  lastContestantRole?: DualMcRole;
  variantIdx?: number;
}): DualMcScriptSegment[] {
  const seatCount = Math.max(2, Math.min(8, options.seatCount || 4));
  const firstRound = options.firstRound || "khoiDong";
  const roundLabel = ROUND_VI_LABELS[firstRound] || "Khởi Động";
  const r1: DualMcRole =
    options.lastContestantRole === "khanh_vy" ? "ngoc_huy" : "khanh_vy";
  const r2: DualMcRole = r1 === "khanh_vy" ? "ngoc_huy" : "khanh_vy";
  const variant = Math.abs(options.variantIdx ?? 0) % 2;

  if (variant === 1) {
    return [
      {
        role: r1,
        kind: "breather",
        pauseAfterMs: 320,
        text: `Vậy là ${seatCount} nhà leo núi tài năng của chúng ta đã sẵn sàng bước vào hành trình chinh phục đỉnh cao tri thức.`,
      },
      {
        role: r2,
        kind: "breather",
        pauseAfterMs: 380,
        text: "Chúc tất cả các bạn giữ được sự bình tĩnh, tự tin và bứt phá hết mình qua từng vòng thi.",
      },
      {
        role: r1,
        kind: "ready_check",
        pauseAfterMs: 650,
        text: "Các bạn đã sẵn sàng chưa?",
      },
      {
        role: r2,
        kind: "round_transition",
        pauseAfterMs: 0,
        text: `Ngay bây giờ, chúng ta hãy cùng đến với phần thi đầu tiên: ${roundLabel}!`,
      },
    ];
  }

  return [
    {
      role: r1,
      kind: "breather",
      pauseAfterMs: 320,
      text: `${seatCount} gương mặt đầy bản lĩnh và tự tin đã có mặt đông đủ trên sân khấu của Đường lên đỉnh Olympia.`,
    },
    {
      role: r2,
      kind: "breather",
      pauseAfterMs: 400,
      text: "Hy vọng các bạn sẽ giữ vững tâm lý thật bình tĩnh, tự tin và thi đấu hết mình trong suốt bốn phần thi hôm nay.",
    },
    {
      role: r1,
      kind: "ready_check",
      pauseAfterMs: 650,
      text: "Các bạn đã sẵn sàng chưa?",
    },
    {
      role: r2,
      kind: "round_transition",
      pauseAfterMs: 0,
      text: `Ngay bây giờ, chúng ta sẽ cùng bước vào phần thi đầu tiên: ${roundLabel}!`,
    },
  ];
}

/**
 * In-round & inter-round MC bridging lines ("lời nói đệm") for Khởi Động, VCNV, Tăng Tốc, Về Đích.
 */
export function buildKhoiDongTurnBridgeSegment(options: {
  segKind: "solo" | "shared" | "turn";
  segIdx: number;
  seatId?: number;
  name?: string;
  seatCount?: number;
  rulesetId?: string;
  globalMs?: number | null;
  questions?: number;
  totalSegments?: number;
}): DualMcScriptSegment {
  const role: DualMcRole = options.segIdx % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  if (options.segKind === "solo") {
    const labelName =
      getContestantSpokenName(options.name || "") ||
      `Thí sinh ${(options.seatId ?? options.segIdx) + 1}`;
    const text =
      options.segIdx === 0
        ? `Xin mời thí sinh đầu tiên: ${labelName}. Sẵn sàng!`
        : `Lượt tiếp theo: mời ${labelName}. Bắt đầu!`;
    return {
      role,
      kind: "round_transition",
      seatId: options.seatId,
      pauseAfterMs: 0,
      text,
    };
  }
  const countText = options.seatCount ? `${options.seatCount} ` : "";
  const turnOrdinal = getVietnameseOrdinalLabel(options.segIdx + 1);
  const isFinalMultiTurn = Boolean(options.totalSegments && options.totalSegments > 1 && options.segIdx === options.totalSegments - 1);
  const leadPrefix =
    options.segIdx === 0
      ? options.segKind === "shared"
        ? "Lượt Khởi Động chung đầu tiên"
        : `Lượt Khởi Động ${turnOrdinal}`
      : isFinalMultiTurn
        ? "Lượt Khởi Động cuối cùng"
        : `Lượt Khởi Động ${turnOrdinal}`;

  let text: string;
  if (options.globalMs && options.globalMs > 0) {
    const sec = Math.round(options.globalMs / 1000);
    text = `${leadPrefix}, ${sec} giây cho cả ${countText}thí sinh. Bắt đầu!`;
  } else if (options.questions && (options.rulesetId === "O23" || (options.totalSegments ?? 1) > 1)) {
    text = `${leadPrefix}, ${options.questions} câu hỏi cho cả ${countText}thí sinh. Bắt đầu!`;
  } else {
    text =
      options.segIdx === 0
        ? options.segKind === "shared"
          ? `Lượt Khởi Động chung đầu tiên cho cả ${countText}thí sinh. Sẵn sàng!`
          : `Lượt Khởi Động đầu tiên cho cả ${countText}thí sinh. Sẵn sàng!`
        : `Phần thi Khởi Động chung cho cả ${countText}thí sinh. Sẵn sàng!`;
  }

  return {
    role,
    kind: "round_transition",
    pauseAfterMs: 0,
    text,
  };
}

/**
 * Rapid inter-turn score readout for O22 / O23 non-final Khởi Động turns while camera sweeps contestants 1..N:
 * - If ALL contestants already have > 0 points: read scores sequentially in order ("20, 30, 10 và 40 điểm") very quickly.
 * - If at least one contestant has 0 points: read concise name + score, grouping tied scores together.
 */
export function buildKhoiDongInterTurnScoreReadout(
  entries: Array<{ seatId: number; name?: string; score: number }>
): string {
  if (!entries || entries.length === 0) return "";
  const allHavePoints = entries.every((e) => (e.score ?? 0) > 0);
  if (allHavePoints) {
    const scores = entries.map((e) => `${Math.round(e.score ?? 0)}`);
    const scoreChain =
      scores.length === 1
        ? `${scores[0]} điểm`
        : `${scores.slice(0, -1).join(", ")} và ${scores[scores.length - 1]} điểm`;
    return `Điểm số các thí sinh lần lượt là: ${scoreChain}.`;
  }

  const groups = new Map<number, string[]>();
  for (const e of entries) {
    const sc = Math.round(e.score ?? 0);
    const cleanName = getContestantSpokenName(e.name || "") || `Thí sinh ${e.seatId + 1}`;
    const list = groups.get(sc);
    if (list) list.push(cleanName);
    else groups.set(sc, [cleanName]);
  }

  const parts: string[] = [];
  for (const [score, names] of groups.entries()) {
    const joinedNames =
      names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} và ${names[names.length - 1]}`;
    const scorePhrase = score === 0 ? "chưa có điểm" : `${score} điểm`;
    if (names.length >= 2) {
      parts.push(`${joinedNames} cùng ${scorePhrase}`);
    } else {
      parts.push(`${joinedNames} ${scorePhrase}`);
    }
  }
  return `Điểm số hiện tại: ${parts.join(", ")}.`;
}

function getVietnameseOrdinalLabel(turnCount?: number): string {
  const n = Math.max(1, Math.round(turnCount || 1));
  if (n === 1) return "đầu tiên";
  if (n === 2) return "thứ hai";
  if (n === 3) return "thứ ba";
  if (n === 4) return "thứ tư";
  if (n === 5) return "thứ năm";
  return `thứ ${n}`;
}

export function buildKhoiDongFinalScoreTransitionSegment(): DualMcScriptSegment {
  return {
    role: "khanh_vy",
    kind: "round_transition",
    pauseAfterMs: 0,
    text: "Lượt thi Khởi Động cuối cùng đã khép lại! Hãy cùng xem ngay sau đây các thí sinh đang giành được bao nhiêu điểm và có thành tích ra sao sau phần thi đầu tiên!",
  };
}

export function buildVcnvGridRevealBridgeSegments(options?: {
  selectorName?: string;
  selectorSeat?: number | null;
  turnCount?: number;
}): DualMcScriptSegment[] {
  const cleanSelector = options?.selectorName ? getContestantSpokenName(options.selectorName) : "";
  const ordinal = getVietnameseOrdinalLabel(options?.turnCount ?? 1);
  const segs: DualMcScriptSegment[] = [
    {
      role: "ngoc_huy",
      kind: "round_transition",
      pauseAfterMs: 120,
      text: "Sau đây là các hàng ngang gợi ý cho các thí sinh!",
    },
  ];
  if (cleanSelector) {
    segs.push({
      role: "khanh_vy",
      kind: "round_transition",
      seatId: options?.selectorSeat ?? undefined,
      pauseAfterMs: 0,
      text:
        (options?.turnCount ?? 1) <= 1
          ? `Người đầu tiên lựa chọn hàng ngang là bạn ${cleanSelector}!`
          : `Thí sinh lựa chọn hàng ngang ${ordinal} là bạn ${cleanSelector}!`,
    });
  }
  return segs;
}

export function buildVcnvRowBridgeSegment(options: {
  mode: "grid_reveal" | "selecting" | "question_lead" | "grid_return";
  rowIdx?: number;
  letterCount?: number;
  unit?: "chữ cái" | "chữ số" | "ký tự";
  selectorName?: string;
  selectorSeat?: number | null;
  turnCount?: number;
}): DualMcScriptSegment {
  const cleanSelector = options.selectorName ? getContestantSpokenName(options.selectorName) : "";
  const ordinal = getVietnameseOrdinalLabel(options.turnCount);

  if (options.mode === "grid_reveal") {
    return buildVcnvGridRevealBridgeSegments(options)[0];
  }

  if (options.mode === "grid_return") {
    return {
      role: "khanh_vy",
      kind: "breather",
      seatId: options.selectorSeat ?? undefined,
      pauseAfterMs: 0,
      text: cleanSelector
        ? `Chúng ta hãy cùng tiếp tục quay trở lại bảng hàng ngang gợi ý. Thí sinh lựa chọn hàng ngang ${ordinal} là bạn ${cleanSelector}!`
        : "Chúng ta hãy cùng tiếp tục lựa chọn hàng ngang gợi ý tiếp theo để sớm giải mã Chướng Ngại Vật!",
    };
  }

  const rowIdx = options.rowIdx ?? 0;
  const role: DualMcRole = rowIdx % 2 === 0 ? "khanh_vy" : "ngoc_huy";

  if (options.mode === "question_lead") {
    return {
      role,
      kind: "round_transition",
      pauseAfterMs: 0,
      text: "Câu hỏi:",
    };
  }

  if (rowIdx === 4) {
    return {
      role,
      kind: "round_transition",
      pauseAfterMs: 0,
      text: "Và bây giờ là câu hỏi gợi ý cuối cùng tại ô trung tâm của Vượt Chướng Ngại Vật, với nội dung câu hỏi như sau:",
    };
  }
  const unit = options.unit || "chữ cái";
  const lenText =
    options.letterCount && options.letterCount > 0
      ? ` gồm ${options.letterCount} ${unit}`
      : "";
  return {
    role,
    kind: "round_transition",
    seatId: options.selectorSeat ?? undefined,
    pauseAfterMs: 0,
    text: cleanSelector
      ? `Bạn ${cleanSelector} lựa chọn hàng ngang số ${rowIdx + 1}${lenText}, với nội dung câu hỏi như sau:`
      : `Hàng ngang số ${rowIdx + 1}${lenText}, với nội dung câu hỏi như sau:`,
  };
}

export function buildTangTocFinalSuspenseSegment(): DualMcScriptSegment {
  return {
    role: "khanh_vy",
    kind: "hype",
    pauseAfterMs: 0,
    text: "Thời gian suy nghĩ của câu hỏi Tăng Tốc cuối cùng đã khép lại! Số điểm tối đa ở câu hỏi thứ tư này sẽ tạo ra bước ngoặt cực kỳ quan trọng trước khi chúng ta bước vào phần thi Về Đích. Hãy cùng hồi hộp chờ xem kết quả ngay sau đây!",
  };
}

export interface ScoreAwardEntry {
  seatId: number;
  name: string;
  points: number;
  noAnswer?: boolean;
}

function formatGroupedContestantPhrase(names: string[]): string {
  const clean = names.map(getContestantSpokenName).filter(Boolean);
  if (clean.length === 0) return "";
  if (clean.length === 1) return `bạn ${clean[0]}`;
  if (clean.length === 2) return `hai bạn ${clean[0]} và ${clean[1]}`;
  if (clean.length === 3) return `ba bạn ${clean[0]}, ${clean[1]} và ${clean[2]}`;
  return `${clean.length} bạn ${clean.slice(0, -1).join(", ")} và ${clean[clean.length - 1]}`;
}

export function buildGroupedScoreAwardAnnouncement(
  entries: ScoreAwardEntry[],
  options: {
    round: "vcnv" | "tangToc";
    rowIdx?: number;
  }
): string {
  if (!entries || entries.length === 0) return "";

  const tiers = new Map<number, string[]>();
  for (const e of entries) {
    const pts = Math.max(0, Math.round(e.points || 0));
    const list = tiers.get(pts) ?? [];
    list.push(e.name || `Thí sinh ${e.seatId + 1}`);
    tiers.set(pts, list);
  }

  const positiveTiers = Array.from(tiers.entries())
    .filter(([pts]) => pts > 0)
    .sort((a, b) => b[0] - a[0]);
  const zeroNames = tiers.get(0) ?? [];

  if (options.round === "vcnv") {
    if (positiveTiers.length === 0) {
      return options.rowIdx === 4
        ? "Chưa có thí sinh nào ghi thêm điểm ở câu hỏi ô trung tâm."
        : "Chưa có thí sinh nào ghi thêm điểm ở hàng ngang vừa rồi.";
    }
    const [pts, winNames] = positiveTiers[0];
    const winPhrase = formatGroupedContestantPhrase(winNames);
    const sameVerb = winNames.length > 1 ? "cùng ghi thêm" : "ghi thêm";
    return `Chúc mừng ${winPhrase} đã trả lời chính xác và ${sameVerb} ${pts} điểm!`;
  }

  // Tăng Tốc grouped scores (40 / 30 / 20 / 10): omit 0-point contestants strictly
  if (positiveTiers.length === 0) {
    return "Ở câu hỏi Tăng tốc vừa rồi, chưa có thí sinh nào ghi thêm điểm.";
  }

  const clauses = positiveTiers.map(([pts, names], idx) => {
    const phrase = formatGroupedContestantPhrase(names);
    const sameVerb = names.length > 1 ? "cùng ghi thêm" : "ghi thêm";
    const speedTag = idx === 0 && names.length === 1 ? " nhanh nhất" : "";
    return `${phrase}${speedTag} ${sameVerb} ${pts} điểm`;
  });

  return `Tổng kết điểm câu Tăng Tốc vừa rồi: ${clauses.join(", ")}.`;
}

export function buildTangTocBridgeSegment(options: {
  qIdx: number;
  totalQuestions: number;
  timeSec?: number;
  questionType?: string;
}): DualMcScriptSegment {
  const role: DualMcRole = options.qIdx % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  const sec = Math.max(10, Math.round(options.timeSec || 30));
  const qt = (options.questionType || "").toLowerCase();
  const typeHint =
    qt === "video"
      ? " dạng video dữ kiện"
      : qt === "arrange"
      ? " dạng sắp xếp hình ảnh"
      : qt === "iq" || qt === "logic"
      ? " dạng tư duy logic"
      : "";
  if (options.qIdx <= 0) {
    return {
      role,
      kind: "round_transition",
      pauseAfterMs: 0,
      text: `Và ngay bây giờ, chúng ta sẽ đến với câu hỏi Tăng Tốc số 1${typeHint} với thời gian ${sec} giây suy nghĩ. Chúc các bạn nhập đáp án thật nhanh và chính xác!`,
    };
  }
  if (options.totalQuestions > 1 && options.qIdx >= options.totalQuestions - 1) {
    return {
      role,
      kind: "hype",
      pauseAfterMs: 0,
      text: `Chúng ta chuẩn bị bước vào câu hỏi Tăng Tốc số ${options.qIdx + 1}, cũng là câu hỏi cuối cùng${typeHint} với quỹ thời gian ${sec} giây. Hãy bứt phá tốc độ tối đa nhé!`,
    };
  }
  return {
    role,
    kind: "round_transition",
    pauseAfterMs: 0,
    text: `Tiếp theo là câu hỏi Tăng Tốc số ${options.qIdx + 1}${typeHint} với thời gian ${sec} giây suy nghĩ. Các thí sinh hãy tập trung quan sát màn hình!`,
  };
}

export function buildVeDichBridgeSegment(options: {
  kind: "pre_stage" | "on_stage" | "choosing" | "package_ready" | "seat_done";
  seatId: number;
  name?: string;
  score: number;
  turnIdx: number;
  totalTurns: number;
  packagePoints?: number[];
  rulesetId?: string;
  o22Quarter?: number;
}): DualMcScriptSegment {
  const role: DualMcRole = options.turnIdx % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  const labelName = getContestantSpokenName(options.name || "") || `Thí sinh ${options.seatId + 1}`;
  const isO22Q1 = options.rulesetId === "O22" && (!options.o22Quarter || options.o22Quarter === 1);
  const isO13To19 = Boolean(options.rulesetId && /^O1[3-9]$/.test(options.rulesetId));
  const isO20To21 = Boolean(options.rulesetId && /^O2[01]$/.test(options.rulesetId));
  if (options.kind === "pre_stage") {
    const scoreClause =
      options.score === 0 ? "hiện chưa có điểm" : `đang sở hữu ${options.score} điểm`;
    const formatNote = isO22Q1
      ? " Với thể thức 2 câu hỏi mức 20 và 40 điểm, đây sẽ là cơ hội bứt tốc rất đáng chờ đợi."
      : isO13To19
      ? " Thí sinh sẽ lựa chọn gói câu hỏi 40, 60 hoặc 80 điểm mang tính quyết định."
      : isO20To21
      ? " Với thể thức chọn 3 câu hỏi trong các mức 10, 20 hoặc 30 điểm, chiến thuật phân bổ điểm số sẽ rất quan trọng."
      : " Mỗi câu hỏi 20 hoặc 30 điểm đều có thể xoay chuyển cục diện trận đấu.";
    const text =
      options.turnIdx === 0
        ? `Lượt thi Về Đích đầu tiên sẽ là phần thi của bạn ${labelName}, ${scoreClause}.${formatNote}`
        : options.totalTurns > 1 && options.turnIdx >= options.totalTurns - 1
          ? `Lượt thi Về Đích cuối cùng hôm nay sẽ là phần thi của bạn ${labelName}, ${scoreClause}.${formatNote}`
          : `Tiếp theo sẽ là phần thi Về Đích của bạn ${labelName}, ${scoreClause}.${formatNote}`;
    return {
      role,
      kind: "round_transition",
      seatId: options.seatId,
      pauseAfterMs: 0,
      text,
    };
  }
  if (options.kind === "on_stage") {
    const scoreClause = options.score === 0 ? "chưa có điểm" : `${options.score} điểm`;
    const text =
      options.turnIdx === 0
        ? `Xin mời bạn ${labelName} (${scoreClause}) tự tin bước lên vị trí Về Đích để bắt đầu phần thi của mình.`
        : options.totalTurns > 1 && options.turnIdx >= options.totalTurns - 1
          ? `Xin mời bạn ${labelName} (${scoreClause}) bước lên bục Về Đích, tất cả đang hướng về bạn.`
          : `Xin mời bạn ${labelName} (${scoreClause}) bước lên vị trí Về Đích. Chúc bạn thật bình tĩnh và tự tin!`;
    return {
      role,
      kind: "round_transition",
      seatId: options.seatId,
      pauseAfterMs: 0,
      text,
    };
  }
  if (options.kind === "choosing") {
    const promptByFormat = isO22Q1
      ? `Mời bạn ${labelName} cân nhắc lựa chọn mức điểm cho 2 câu hỏi Về Đích (20 hoặc 40 điểm).`
      : isO13To19
      ? `Xin mời bạn ${labelName} lựa chọn gói câu hỏi Về Đích: 40, 60 hay 80 điểm?`
      : isO20To21
      ? `Xin mời bạn ${labelName} lựa chọn 3 câu hỏi Về Đích trong các mức 10, 20 hoặc 30 điểm!`
      : `Mời bạn ${labelName} lựa chọn mức điểm phù hợp cho 3 câu hỏi ở lượt Về Đích của mình.`;
    return {
      role: role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy",
      kind: "breather",
      seatId: options.seatId,
      pauseAfterMs: 0,
      text: promptByFormat,
    };
  }
  if (options.kind === "package_ready") {
    const pts = options.packagePoints || [];
    const total = pts.reduce((a, b) => a + b, 0);
    const pkgText = pts.join(" - ");
    const tacticNote =
      total >= 80
        ? "Một lựa chọn rất bản lĩnh và đầy quyết tâm bứt phá!"
        : total <= 60 && pts.length >= 3
        ? "Một chiến thuật chắc chắn để bảo toàn điểm số."
        : "Sự kết hợp rất cân bằng giữa an toàn và cơ hội tăng tốc.";
    return {
      role,
      kind: "round_transition",
      seatId: options.seatId,
      pauseAfterMs: 0,
      text: pkgText
        ? `Bạn ${labelName} đã chốt gói ${pkgText} điểm. ${tacticNote} Chúng ta hãy đến với câu hỏi đầu tiên!`
        : `Gói câu hỏi của bạn ${labelName} đã sẵn sàng. Hãy thật tập trung nhé!`,
    };
  }
  return {
    role: role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy",
    kind: "breather",
    seatId: options.seatId,
    pauseAfterMs: 0,
    text:
      options.score === 0
        ? `Bạn ${labelName} đã nỗ lực hoàn thành lượt Về Đích. Xin cảm ơn bạn, mời bạn trở về vị trí.`
        : `Bạn ${labelName} khép lại phần thi Về Đích với ${options.score} điểm. Xin mời bạn trở về vị trí với thật nhiều tràng pháo tay!`,
  };
}

export function buildVeDichFormatFiller(options: {
  name?: string;
  points: number;
  qIdx: number;
  questionType?: "theory" | "practice";
  hopeStarActive?: boolean;
}): string {
  const cleanName = getContestantSpokenName(options.name || "") || "bạn";
  const pts = Math.max(10, Math.round(options.points || 20));
  if (options.questionType === "practice") {
    return `Câu hỏi thực hành trị giá ${pts} điểm đang chờ bạn ${cleanName}${
      options.hopeStarActive ? " cùng Ngôi sao hy vọng nhân đôi điểm số" : ""
    }. Hãy quan sát thật kỹ nhé!`;
  }
  if (pts >= 30) {
    return `Câu hỏi giá trị cao ${pts} điểm ở vị trí số ${options.qIdx + 1}${
      options.hopeStarActive ? " kèm Ngôi sao hy vọng" : ""
    } — một cơ hội tạo bước ngoặt lớn cho bạn ${cleanName}.`;
  }
  return `Chúng ta cùng đến với câu hỏi ${pts} điểm tiếp theo dành cho bạn ${cleanName}.`;
}

export function buildVeDichUrgencyCountdown(name?: string): string {
  const cleanName = getContestantSpokenName(name || "");
  return cleanName
    ? `Bạn ${cleanName}, thời gian không còn nhiều: 3... 2... 1!`
    : `Hết giờ đến nơi rồi: 3... 2... 1!`;
}

export function buildRoundCompleteBridgeSegment(round: string): DualMcScriptSegment {
  const label = ROUND_VI_LABELS[round] || "này";
  return {
    role: "khanh_vy",
    kind: "round_transition",
    pauseAfterMs: 0,
    text: `Vậy là phần thi ${label} đã khép lại! Chúng ta hãy cùng điểm lại kết quả và sẵn sàng cho chặng đua tiếp theo!`,
  };
}

/**
 * Continuous contestant introduction script (used when skipping 3D animation or fast intro),
 * chaining all 2-8 contestants and then post-intro breathers -> ready check -> round 1 transition.
 */
export function buildContestantIntroContinuousScript(
  seats: ContestantScriptInput[],
  options?: {
    firstRound?: string;
    includeBreather?: boolean;
    variantIdx?: number;
  }
): DualMcScriptSegment[] {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) return [];

  const segments: DualMcScriptSegment[] = active.map((seat, idx) => ({
    role: idx % 2 === 0 ? "khanh_vy" : "ngoc_huy",
    kind: "contestant_intro",
    seatId: seat.id,
    pauseAfterMs: 280,
    text: formatContestantIntroLine(seat, idx, active.length),
  }));

  if (options?.includeBreather !== false) {
    const lastRole = segments[segments.length - 1]?.role ?? "ngoc_huy";
    segments.push(
      ...buildPostIntroBreatherScript({
        seatCount: active.length,
        firstRound: options?.firstRound,
        lastContestantRole: lastRole,
        variantIdx: options?.variantIdx,
      })
    );
  } else if (segments.length > 0) {
    segments[segments.length - 1].pauseAfterMs = 0;
  }

  return segments;
}

/**
 * Progressive Summary Score TTS tempo scale by contestant count (2..8 seats).
 * Higher contestant counts scale TTS faster so each contestant reveal fits comfortably
 * inside shorter auto-advance / manual stepping windows without clipping or lag.
 */
export function getSummaryTtsRateScale(seatCount: number): number {
  const n = Math.max(2, Math.min(8, Math.round(seatCount || 4)));
  if (n <= 3) return 1.0;
  if (n === 4) return 1.06;
  if (n === 5) return 1.14;
  if (n === 6) return 1.22;
  if (n === 7) return 1.3;
  return 1.38;
}

/**
 * Inter-round Score Summary step segment (score ascending order).
 */
export function buildScoreSummaryStepSegment(
  seat: ContestantScriptInput,
  index: number,
  total: number,
  options?: { isTiedTopWithPrev?: boolean; pauseAfterMs?: number; concise?: boolean; totalSeats?: number; isAllZero?: boolean }
): DualMcScriptSegment {
  const role: DualMcRole = index % 2 === 0 ? "khanh_vy" : "ngoc_huy";
  const name = getContestantSpokenName(seat.name) || `Thí sinh ${seat.id + 1}`;
  const useConcise = Boolean(options?.concise ?? (options?.totalSeats ?? total) >= 6);
  const isZero = seat.score === 0;
  const allZero = Boolean(options?.isAllZero) && isZero;
  let text: string;
  if (index === total - 1 && total > 1 && !allZero) {
    if (useConcise) {
      text = options?.isTiedTopWithPrev
        ? `Đồng dẫn đầu: bạn ${name}, ${isZero ? "chưa ghi được điểm" : `${seat.score} điểm`}.`
        : `Tạm dẫn đầu: bạn ${name}, ${isZero ? "chưa ghi được điểm" : `${seat.score} điểm`}.`;
    } else {
      text = options?.isTiedTopWithPrev
        ? `Cùng chia sẻ vị trí dẫn đầu là bạn ${name} ${isZero ? "nhưng hiện chưa ghi được điểm" : `với ${seat.score} điểm`}.`
        : `Và tạm dẫn đầu sau phần thi này là bạn ${name} ${isZero ? "nhưng hiện chưa ghi được điểm" : `với ${seat.score} điểm`}.`;
    }
  } else if (useConcise) {
    text = isZero
      ? `Bạn ${name}: chưa ghi được điểm, cần nỗ lực hơn.`
      : `Bạn ${name}: ${seat.score} điểm.`;
  } else if (index === 0) {
    text = isZero
      ? `Bạn ${name} hiện chưa ghi được điểm, cần nỗ lực hơn ở các phần thi tiếp theo.`
      : `Bạn ${name} hiện đang có ${seat.score} điểm.`;
  } else {
    const midZeroVariants = [
      `Bạn ${name} cũng chưa ghi được điểm nào, hãy chắt chiu cơ hội ở phía trước.`,
      `Tiếp nối trong bảng điểm, bạn ${name} vẫn đang chờ điểm số đầu tiên của mình.`,
      `Cũng chưa mở được điểm số là bạn ${name}, chúc bạn sớm bứt phá.`,
      `Ở lượt vừa rồi bạn ${name} chưa ghi được điểm, nhưng chặng đường phía trước vẫn còn dài.`,
    ];
    const midScoreVariants = [
      `Xếp ngay phía trên là bạn ${name} với ${seat.score} điểm.`,
      `Tiếp nối trong bảng điểm, bạn ${name} đang sở hữu ${seat.score} điểm.`,
      `Ghi được ${seat.score} điểm tính đến lúc này là bạn ${name}.`,
      `Hiện có ${seat.score} điểm trong tay là bạn ${name}.`,
    ];
    const vIdx = (index + seat.id) % (isZero ? midZeroVariants.length : midScoreVariants.length);
    text = isZero ? midZeroVariants[vIdx] : midScoreVariants[vIdx];
  }

  return {
    role,
    kind: "summary_item",
    seatId: seat.id,
    pauseAfterMs: options?.pauseAfterMs ?? 0,
    text,
  };
}

/**
 * Inter-round tactical commentary strictly derived from actual scores and next round.
 */
export function buildScoreSummaryCommentary(
  seats: ContestantScriptInput[],
  options?: { completedRound?: string; nextRound?: string; startRole?: DualMcRole }
): DualMcScriptSegment[] {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) return [];

  const sortedDesc = [...active].sort((a, b) => b.score - a.score || a.id - b.id);
  const maxScore = sortedDesc[0].score;
  const secondScore = sortedDesc[1]?.score ?? maxScore;
  const gapTop2 = maxScore - secondScore;
  const leaders = sortedDesc.filter((s) => s.score === maxScore);
  const leaderName = getContestantSpokenName(sortedDesc[0].name);
  const nextLabel = ROUND_VI_LABELS[options?.nextRound || ""] || "tiếp theo";
  const role: DualMcRole = options?.startRole ?? "ngoc_huy";

  let text: string;
  if (maxScore === 0) {
    text = `Tất cả các thí sinh hiện đều chưa ghi được điểm, các bạn cần nỗ lực và cố gắng hơn nữa. Cơ hội bứt phá vẫn đang rộng mở ở phần thi ${nextLabel}!`;
  } else if (leaders.length >= 2) {
    text = `Cục diện đang vô cùng cân bằng khi có tới ${leaders.length} thí sinh cùng dẫn đầu với ${maxScore} điểm. Cơ hội bứt phá ở phía trước vẫn chia đều cho tất cả các bạn!`;
  } else if (gapTop2 <= 20) {
    text = `Khoảng cách giữa các thí sinh hiện rất sít sao, chỉ ${gapTop2} điểm cách biệt ở nhóm dẫn đầu. Phần thi ${nextLabel} hứa hẹn sẽ còn nhiều bất ngờ!`;
  } else if (gapTop2 <= 60) {
    text = `Bạn ${leaderName} đang tạm nắm giữ lợi thế với ${maxScore} điểm, nhưng cục diện hoàn toàn có thể đảo chiều trong phần thi ${nextLabel}.`;
  } else {
    text = `Bạn ${leaderName} đang tạo ra một cách biệt khá an toàn với ${maxScore} điểm. Tuy nhiên, các nhà leo núi còn lại vẫn còn nhiều cơ hội ghi điểm ở phần thi ${nextLabel}!`;
  }

  return [
    {
      role,
      kind: "summary_commentary",
      pauseAfterMs: 0,
      text,
    },
  ];
}

/**
 * Inter-round full score summary script (ascending score order + tactical commentary).
 */
export function buildScoreSummaryScript(
  seats: ContestantScriptInput[],
  options?: { completedRound?: string; nextRound?: string; includeCommentary?: boolean }
): DualMcScriptSegment[] {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) return [];

  const sortedAsc = [...active].sort((a, b) => a.score - b.score || a.id - b.id);
  const maxScore = Math.max(...sortedAsc.map((s) => s.score));
  const isAllZero = maxScore === 0;
  const segments: DualMcScriptSegment[] = sortedAsc.map((seat, idx) => {
    const prev = idx > 0 ? sortedAsc[idx - 1] : null;
    const isTiedTopWithPrev = Boolean(
      !isAllZero && prev && prev.score === maxScore && seat.score === maxScore
    );
    return buildScoreSummaryStepSegment(seat, idx, sortedAsc.length, {
      isTiedTopWithPrev,
      isAllZero,
      pauseAfterMs: 260,
    });
  });

  if (options?.includeCommentary !== false) {
    const lastRole = segments[segments.length - 1]?.role ?? "khanh_vy";
    const nextRole: DualMcRole = lastRole === "khanh_vy" ? "ngoc_huy" : "khanh_vy";
    segments.push(
      ...buildScoreSummaryCommentary(active, {
        completedRound: options?.completedRound,
        nextRound: options?.nextRound,
        startRole: nextRole,
      })
    );
  } else if (segments.length > 0) {
    segments[segments.length - 1].pauseAfterMs = 0;
  }

  return segments;
}

function getRankAudioAndPitch(
  rank: number,
  position: number,
  isTiedRank3OrHigher: boolean
): {
  awardLabel: "Quán quân" | "Giải Nhì" | "Giải Ba" | "Đồng Giải Ba";
  spokenAwardLabel: string;
  audioTrack:
    | "6_NhacKhac/summary_rank_1"
    | "6_NhacKhac/summary_rank_2"
    | "6_NhacKhac/summary_rank_3"
    | "6_NhacKhac/summary_rank_4";
  playbackRate: number;
} {
  if (rank === 1) {
    return {
      awardLabel: "Quán quân",
      spokenAwardLabel: "Quán quân",
      audioTrack: "6_NhacKhac/summary_rank_1",
      playbackRate: 1.0,
    };
  }
  if (rank === 2) {
    return {
      awardLabel: "Giải Nhì",
      spokenAwardLabel: "Giải Nhì",
      audioTrack: "6_NhacKhac/summary_rank_2",
      playbackRate: 1.0,
    };
  }
  if (rank === 3 && !isTiedRank3OrHigher && position <= 3) {
    return {
      awardLabel: "Giải Ba",
      spokenAwardLabel: "Giải Ba",
      audioTrack: "6_NhacKhac/summary_rank_3",
      playbackRate: 1.0,
    };
  }

  // Rank 3 tied or position >= 4 -> NEVER "Giải Tư", always "Đồng Giải Ba"
  const effectivePos = Math.max(4, position, rank);
  const rate =
    effectivePos <= 4
      ? 1.0
      : Math.max(0.85, +(1.0 - (effectivePos - 4) * 0.02).toFixed(2));
  return {
    awardLabel: "Đồng Giải Ba",
    spokenAwardLabel: "đồng Giải Ba",
    audioTrack:
      position === 3 && rank === 3
        ? "6_NhacKhac/summary_rank_3"
        : "6_NhacKhac/summary_rank_4",
    playbackRate: rate,
  };
}

/**
 * Computes authoritative Olympia rankings (never emitting "Giải Tư"):
 * - CHP winner takes 1st place when resolving top tie
 * - Ranks 5..8 reuse `6_NhacKhac/summary_rank_4` with subtle pitch/playbackRate step-down (0.98..0.92)
 */
export function computeOlympiaMatchRankings(
  seats: ContestantScriptInput[],
  chpWinnerSeatId?: number | null
): OlympiaRankedContestant[] {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) return [];

  const sortedDesc = [...active].sort((a, b) => {
    const aChp = chpWinnerSeatId != null && a.id === chpWinnerSeatId ? 1 : 0;
    const bChp = chpWinnerSeatId != null && b.id === chpWinnerSeatId ? 1 : 0;
    if (aChp !== bChp) return bChp - aChp;
    if (b.score !== a.score) return b.score - a.score;
    return a.id - b.id;
  });

  const rawRanks: number[] = [];
  for (let i = 0; i < sortedDesc.length; i++) {
    if (i === 0) {
      rawRanks.push(1);
    } else {
      const prev = sortedDesc[i - 1];
      const cur = sortedDesc[i];
      const prevWasChp = chpWinnerSeatId != null && prev.id === chpWinnerSeatId;
      if (!prevWasChp && cur.score === prev.score) {
        rawRanks.push(rawRanks[i - 1]);
      } else {
        rawRanks.push(i + 1);
      }
    }
  }

  const rank3Count = rawRanks.filter((r) => r === 3).length;
  const hasRank4Plus = sortedDesc.length >= 4;

  return sortedDesc.map((seat, idx) => {
    const position = idx + 1;
    const rank = rawRanks[idx];
    const isTiedRank3OrHigher = rank === 3 && (rank3Count >= 2 || hasRank4Plus);
    const meta = getRankAudioAndPitch(rank, position, isTiedRank3OrHigher);
    return {
      seat,
      rank,
      position,
      awardLabel: meta.awardLabel,
      spokenAwardLabel: meta.spokenAwardLabel,
      audioTrack: meta.audioTrack,
      playbackRate: meta.playbackRate,
      pitchRate: meta.playbackRate,
    };
  });
}

/**
 * Post-match summary MC opening at CAM 3 (`currentIndex: -1`) before manual TS1 -> TSX stepping.
 */
export function buildPostMatchMcOpeningSegment(options?: {
  roomName?: string;
  seatCount?: number;
  variantIdx?: number;
}): DualMcScriptSegment[] {
  const ctx = parseCompetitionContextForTTS(options?.roomName, options?.seatCount);
  const trimmed = ctx.competitionName;
  const variant = Math.abs(options?.variantIdx ?? 0) % 2;
  const matchLabel = ctx.isSandbox
    ? `cuộc thi Sandbox${ctx.isGenericOlympia ? "" : ` ${trimmed}`}`
    : trimmed && !ctx.isGenericOlympia
      ? `trận đấu ${trimmed}`
      : "";

  if (variant === 1) {
    return [
      {
        role: "khanh_vy",
        kind: "post_match_opening",
        pauseAfterMs: 280,
        text: matchLabel
          ? `Tất cả các phần thi của ${matchLabel} đã khép lại! Xin mời quý vị cùng nhìn lại điểm số chung cuộc của từng nhà leo núi.`
          : "Tất cả các phần thi đã chính thức khép lại! Xin mời quý vị cùng điểm lại thành tích chung cuộc của từng thí sinh.",
      },
      {
        role: "ngoc_huy",
        kind: "post_match_opening",
        pauseAfterMs: 0,
        text: "Chúng ta sẽ cùng đến với phần tổng kết điểm số của các bạn thí sinh ngay sau đây!",
      },
    ];
  }

  return [
    {
      role: "khanh_vy",
      kind: "post_match_opening",
      pauseAfterMs: 280,
      text: "Sau những màn tranh tài kịch tính, chúng ta đã hoàn thành tất cả các vòng thi của chương trình Đường lên đỉnh Olympia hôm nay!",
    },
    {
      role: "ngoc_huy",
      kind: "post_match_opening",
      pauseAfterMs: 0,
      text: "Ngay bây giờ, hãy cùng Khánh Vy và Ngọc Huy điểm lại điểm số và thứ hạng chung cuộc của từng thí sinh từ vị trí số 1 nhé!",
    },
  ];
}

/**
 * Post-match manual Host stepping helper (Design Sync Update #2 / R6):
 * - Looks up contestant strictly in seat order TS1 -> TS2 -> ... -> TSX (never re-sorted by score)
 * - Reads score + authentic Olympia rank (Giải Nhất / Giải Nhì / Giải Ba / Đồng Giải Ba — NEVER "Giải Tư")
 * - Attaches actual rank's `audioTrack` (`6_NhacKhac/summary_rank_1..4`) and `playbackRate`/`pitchRate` (0.98..0.92 for ranks 5..8)
 * - `pauseAfterMs: 0` (manual Host control, no auto-advance)
 */
export function buildPostMatchContestantSummarySegment(
  seats: ContestantScriptInput[],
  seatIdOrIndex: number,
  options?: {
    bySeatId?: boolean;
    chpWinnerSeatId?: number | null;
    seatRanks?: Record<number, number>;
    stepIndex?: number;
    totalSeats?: number;
  }
): DualMcScriptSegment | null {
  const orderedBySeat = [...normalizeIntroSeats(seats)].sort((a, b) => a.id - b.id);
  if (orderedBySeat.length === 0) return null;

  let seatIdx = -1;
  if (options?.bySeatId !== false) {
    seatIdx = orderedBySeat.findIndex((s) => s.id === seatIdOrIndex);
  }
  if (seatIdx === -1 && seatIdOrIndex >= 0 && seatIdOrIndex < orderedBySeat.length) {
    seatIdx = seatIdOrIndex;
  }
  if (seatIdx === -1) return null;

  const targetSeat = orderedBySeat[seatIdx];
  const rankings = computeOlympiaMatchRankings(orderedBySeat, options?.chpWinnerSeatId);
  const ranked = rankings.find((r) => r.seat.id === targetSeat.id);
  if (!ranked) return null;

  const overrideRank = options?.seatRanks?.[targetSeat.id];
  const effectiveRank = overrideRank ?? ranked.rank;
  const effectivePos = overrideRank ?? ranked.position;
  const meta =
    overrideRank != null
      ? getRankAudioAndPitch(
          effectiveRank,
          effectivePos,
          effectiveRank >= 3 && orderedBySeat.length >= 4
        )
      : {
          awardLabel: ranked.awardLabel,
          spokenAwardLabel: ranked.spokenAwardLabel,
          audioTrack: ranked.audioTrack,
          playbackRate: ranked.playbackRate,
        };

  const name = getContestantSpokenName(targetSeat.name) || `Thí sinh ${targetSeat.id + 1}`;
  const seatNumber = targetSeat.id + 1;
  const role: DualMcRole =
    (options?.stepIndex ?? seatIdx) % 2 === 0 ? "khanh_vy" : "ngoc_huy";
  const useConcise = (options?.totalSeats ?? orderedBySeat.length) >= 6;

  let text: string;
  const omitExactScore = targetSeat.score <= 5;
  if (omitExactScore) {
    const rankShort =
      effectiveRank === 1
        ? "Giải Nhất"
        : effectiveRank === 2
          ? "Giải Nhì"
          : meta.awardLabel === "Giải Ba"
            ? "Giải Ba"
            : "đồng Giải Ba";
    if (useConcise) {
      text = `Vị trí ${seatNumber}, xin cảm ơn bạn ${name} đã tham gia chương trình, chúc mừng bạn giành ${rankShort}!`;
    } else if (effectiveRank === 1) {
      text = `Ở vị trí số ${seatNumber}, xin cảm ơn bạn ${name} đã tham gia chương trình Đường lên đỉnh Olympia và chúc mừng bạn đã giành Giải Nhất chung cuộc!`;
    } else if (effectiveRank === 2) {
      text = `Ở vị trí số ${seatNumber}, xin cảm ơn bạn ${name} đã tham gia chương trình Đường lên đỉnh Olympia và chúc mừng bạn giành Giải Nhì chung cuộc!`;
    } else if (meta.awardLabel === "Giải Ba") {
      text = `Ở vị trí số ${seatNumber}, xin cảm ơn bạn ${name} đã tham gia chương trình Đường lên đỉnh Olympia hôm nay, chúc mừng bạn giành Giải Ba!`;
    } else {
      text = `Ở vị trí số ${seatNumber}, xin cảm ơn bạn ${name} đã tham gia chương trình Đường lên đỉnh Olympia hôm nay, chúc mừng bạn giành đồng Giải Ba.`;
    }
  } else if (effectiveRank === 1) {
    text = useConcise
      ? `Vị trí ${seatNumber}, bạn ${name}: ${targetSeat.score} điểm, Giải Nhất!`
      : `Ở vị trí số ${seatNumber}, bạn ${name} xuất sắc đạt ${targetSeat.score} điểm và giành Giải Nhất chung cuộc!`;
  } else if (effectiveRank === 2) {
    text = useConcise
      ? `Vị trí ${seatNumber}, bạn ${name}: ${targetSeat.score} điểm, Giải Nhì!`
      : `Ở vị trí số ${seatNumber}, bạn ${name} đạt ${targetSeat.score} điểm, giành Giải Nhì chung cuộc!`;
  } else if (meta.awardLabel === "Giải Ba") {
    text = useConcise
      ? `Vị trí ${seatNumber}, bạn ${name}: ${targetSeat.score} điểm, Giải Ba.`
      : `Ở vị trí số ${seatNumber}, bạn ${name} kết thúc trận đấu với ${targetSeat.score} điểm, giành Giải Ba!`;
  } else {
    text = useConcise
      ? `Vị trí ${seatNumber}, bạn ${name}: ${targetSeat.score} điểm, đồng Giải Ba.`
      : `Ở vị trí số ${seatNumber}, bạn ${name} hoàn thành cuộc thi với ${targetSeat.score} điểm và giành đồng Giải Ba.`;
  }

  return {
    role,
    kind: "post_match_item",
    seatId: targetSeat.id,
    pauseAfterMs: 0,
    audioTrack: meta.audioTrack,
    playbackRate: meta.playbackRate,
    pitchRate: meta.playbackRate,
    rank: effectiveRank,
    awardLabel: meta.awardLabel,
    text,
  };
}

/**
 * Script 6 & Follow-up / R8: Computes full final award ceremony plan:
 * - Detects unresolved first-place tie -> outputs `isTieForFirst: true` Câu hỏi phụ notice
 * - Orders award steps low-to-high (Đồng Giải Ba / Giải Ba -> Giải Nhì -> Quán quân)
 * - Never emits "Giải Tư"
 */
export function computeFinalAwardPlan(
  seats: ContestantScriptInput[],
  options?: { chpWinnerSeatId?: number | null }
): AwardCeremonyPlan {
  const active = normalizeIntroSeats(seats);
  if (active.length === 0) {
    return {
      isTieForFirst: false,
      tiedLeaderIds: [],
      rankings: [],
      steps: [],
      segments: [],
    };
  }

  const maxScore = Math.max(...active.map((s) => s.score));
  const topSeats = active.filter((s) => s.score === maxScore);
  const isTieForFirst =
    topSeats.length >= 2 &&
    (options?.chpWinnerSeatId == null ||
      !topSeats.some((s) => s.id === options.chpWinnerSeatId));

  if (isTieForFirst) {
    const tiedLeaderIds = topSeats.map((s) => s.id);
    const names = joinVietnameseNamesWithVa(topSeats.map((s) => s.name));
    const segments: DualMcScriptSegment[] = [
      {
        role: "khanh_vy",
        kind: "tie_notice",
        pauseAfterMs: 300,
        text:
          maxScore === 0
            ? `Thật kịch tính! Sau phần thi Về đích, cả ${topSeats.length} thí sinh đều chưa ghi được điểm: ${names}.`
            : `Thật kịch tính! Sau phần thi Về đích, chúng ta có ${topSeats.length} thí sinh cùng đạt số điểm cao nhất là ${maxScore} điểm: ${names}.`,
      },
      {
        role: "ngoc_huy",
        kind: "tie_notice",
        pauseAfterMs: 0,
        text: "Để tìm ra chủ nhân xứng đáng nhất của chiếc vòng nguyệt quế hôm nay, các bạn sẽ phải bước vào phần thi Câu hỏi phụ!",
      },
    ];
    return {
      isTieForFirst: true,
      tiedLeaderIds,
      rankings: computeOlympiaMatchRankings(active, options?.chpWinnerSeatId),
      steps: [],
      segments,
    };
  }

  const rankings = computeOlympiaMatchRankings(active, options?.chpWinnerSeatId);
  const lowToHigh = [...rankings].reverse();
  const steps: AwardCeremonyStep[] = lowToHigh.map((r) => ({
    rank: r.rank,
    position: r.position,
    awardLabel: r.awardLabel,
    seatIds: [r.seat.id],
    audioTrack: r.audioTrack,
    playbackRate: r.playbackRate,
    pitchRate: r.pitchRate,
  }));

  const segments: DualMcScriptSegment[] = [];
  lowToHigh.forEach((r, idx) => {
    const role: DualMcRole = idx % 2 === 0 ? "khanh_vy" : "ngoc_huy";
    const name = getContestantSpokenName(r.seat.name);
    const school = (r.seat.school || "").trim();
    const schoolClause = school ? `, đến từ ${normalizeVietnameseTTS(school)}` : "";

    if (r.rank === 1) {
      segments.push({
        role,
        kind: "award_item",
        seatId: r.seat.id,
        rank: 1,
        awardLabel: "Quán quân",
        audioTrack: "6_NhacKhac/summary_rank_1",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 650,
        text:
          r.seat.score <= 5
            ? `Và xin được chúc mừng chủ nhân của chiếc vòng nguyệt quế vinh quang hôm nay — Quán quân bạn ${name}${schoolClause}, giành chiến thắng chung cuộc!`
            : `Và xin được chúc mừng chủ nhân của chiếc vòng nguyệt quế vinh quang hôm nay — Quán quân bạn ${name}${schoolClause}, xuất sắc giành chiến thắng chung cuộc với ${r.seat.score} điểm!`,
      });
      segments.push({
        role: role === "khanh_vy" ? "ngoc_huy" : "khanh_vy",
        kind: "award_item",
        seatId: r.seat.id,
        rank: 1,
        awardLabel: "Quán quân",
        audioTrack: "6_NhacKhac/prize_award",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 550,
        text: `Xin mời bạn ${name} bước lên bục vinh quang để đón nhận chiếc vòng nguyệt quế chiến thắng!`,
      });
    } else if (r.rank === 2) {
      segments.push({
        role,
        kind: "award_item",
        seatId: r.seat.id,
        rank: 2,
        awardLabel: "Giải Nhì",
        audioTrack: "6_NhacKhac/summary_rank_2",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 420,
        text:
          r.seat.score <= 5
            ? `Xin cảm ơn bạn ${name}${schoolClause} đã tham gia chương trình, chúc mừng bạn giành Giải Nhì chung cuộc!`
            : `Xin chúc mừng Giải Nhì chung cuộc thuộc về bạn ${name}${schoolClause} với tổng số điểm là ${r.seat.score} điểm!`,
      });
    } else if (r.awardLabel === "Giải Ba") {
      segments.push({
        role,
        kind: "award_item",
        seatId: r.seat.id,
        rank: 3,
        awardLabel: "Giải Ba",
        audioTrack: "6_NhacKhac/summary_rank_3",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 380,
        text:
          r.seat.score <= 5
            ? `Xin cảm ơn bạn ${name}${schoolClause} đã tham gia chương trình, chúc mừng bạn giành Giải Ba!`
            : `Xin chúc mừng Giải Ba thuộc về bạn ${name}${schoolClause} với ${r.seat.score} điểm.`,
      });
    } else {
      segments.push({
        role,
        kind: "award_item",
        seatId: r.seat.id,
        rank: r.rank,
        awardLabel: "Đồng Giải Ba",
        audioTrack: r.audioTrack,
        playbackRate: r.playbackRate,
        pitchRate: r.pitchRate,
        pauseAfterMs: 360,
        text:
          r.seat.score <= 5
            ? `Xin cảm ơn bạn ${name}${schoolClause} đã tham gia chương trình, chúc mừng bạn giành đồng Giải Ba.`
            : `Xin chúc mừng bạn ${name}${schoolClause} về đích ở vị trí thứ ${r.position} và giành đồng Giải Ba với ${r.seat.score} điểm.`,
      });
    }
  });

  return {
    isTieForFirst: false,
    tiedLeaderIds: [],
    rankings,
    steps,
    segments,
  };
}

/**
 * Closing dual-MC thank-you and farewell script (`6_NhacKhac/ending_music`).
 */
export function buildClosingFarewellScript(options?: {
  roomName?: string;
  variantIdx?: number;
}): DualMcScriptSegment[] {
  const ctx = parseCompetitionContextForTTS(options?.roomName);
  const trimmed = ctx.competitionName;
  const variant = Math.abs(options?.variantIdx ?? 0) % 2;
  const closingPrefix = ctx.isSandbox
    ? `Cuộc thi Sandbox${ctx.isGenericOlympia ? " của chương trình Đường lên đỉnh Olympia" : ` ${trimmed}`}`
    : trimmed && !ctx.isGenericOlympia
      ? `Trận đấu ${trimmed} của chương trình Đường lên đỉnh Olympia`
      : "Chương trình Đường lên đỉnh Olympia";

  if (variant === 1) {
    return [
      {
        role: "khanh_vy",
        kind: "farewell",
        pauseAfterMs: 300,
        audioTrack: "6_NhacKhac/ending_music",
        text: `${closingPrefix} xin được khép lại tại đây. Cảm ơn quý vị khán giả, quý thầy cô và gia đình đã luôn dõi theo cổ vũ.`,
      },
      {
        role: "ngoc_huy",
        kind: "farewell",
        pauseAfterMs: 0,
        text: "Ngọc Huy và Khánh Vy xin kính chào tạm biệt và hẹn gặp lại quý vị trong những cuộc hành trình tiếp theo!",
      },
    ];
  }

  return [
    {
      role: "khanh_vy",
      kind: "farewell",
      pauseAfterMs: 300,
      audioTrack: "6_NhacKhac/ending_music",
      text: "Xin cảm ơn các bạn thí sinh đã cống hiến một trận đấu tuyệt vời, cảm ơn quý thầy cô, gia đình và quý vị khán giả đã luôn đồng hành cùng chương trình.",
    },
    {
      role: "ngoc_huy",
      kind: "farewell",
      pauseAfterMs: 0,
      text: "Khánh Vy và Ngọc Huy xin nói lời chào tạm biệt và hẹn gặp lại quý vị trong những cuộc hành trình Đường lên đỉnh Olympia tiếp theo!",
    },
  ];
}

/**
 * Full Final Award Ceremony + optional Closing Farewell script.
 */
export function buildFinalAwardCeremonyScript(
  seats: ContestantScriptInput[],
  options?: {
    chpWinnerSeatId?: number | null;
    roomName?: string;
    includeClosing?: boolean;
    variantIdx?: number;
  }
): DualMcScriptSegment[] {
  const plan = computeFinalAwardPlan(seats, {
    chpWinnerSeatId: options?.chpWinnerSeatId,
  });
  if (plan.isTieForFirst || options?.includeClosing === false) {
    return plan.segments;
  }
  return [
    ...plan.segments,
    ...buildClosingFarewellScript({
      roomName: options?.roomName,
      variantIdx: options?.variantIdx,
    }),
  ];
}

/**
 * Modular Award Tier TTS builder (Design Sync Update #3 / R8):
 * Individually callable per tier: `"third" | "second" | "first" | "closing"`.
 * Integrates seamlessly with `OlympiaAwardsState.tiers` or computes from `seats`.
 */
export function buildAwardTierScript(
  tier: OlympiaAwardScriptTier,
  seats: ContestantScriptInput[],
  options?: {
    chpWinnerSeatId?: number | null;
    tiers?: { first: number[]; second: number[]; third: number[] };
    roomName?: string;
    variantIdx?: number;
  }
): DualMcScriptSegment[] {
  if (tier === "closing") {
    return buildClosingFarewellScript({
      roomName: options?.roomName,
      variantIdx: options?.variantIdx,
    });
  }

  const active = normalizeIntroSeats(seats);
  const rankings = computeOlympiaMatchRankings(active, options?.chpWinnerSeatId);
  const byId = new Map(active.map((s) => [s.id, s]));

  if (tier === "third") {
    const thirdIds = options?.tiers?.third;
    const thirdEntries = thirdIds
      ? thirdIds
          .map((id) => rankings.find((r) => r.seat.id === id) || (byId.get(id) ? {
            seat: byId.get(id)!,
            rank: 3,
            position: 3,
            awardLabel: (thirdIds.length >= 2 ? "Đồng Giải Ba" : "Giải Ba") as "Giải Ba" | "Đồng Giải Ba",
            spokenAwardLabel: thirdIds.length >= 2 ? "đồng Giải Ba" : "Giải Ba",
            audioTrack: "6_NhacKhac/summary_rank_3" as const,
            playbackRate: 1.0,
            pitchRate: 1.0,
          } : null))
          .filter((x): x is OlympiaRankedContestant => Boolean(x))
      : rankings.filter((r) => r.rank >= 3);

    if (thirdEntries.length === 0) return [];

    if (thirdEntries.length === 1) {
      const r = thirdEntries[0];
      const name = getContestantSpokenName(r.seat.name);
      const school = (r.seat.school || "").trim();
      const schoolClause = school ? `, đến từ ${normalizeVietnameseTTS(school)}` : "";
      return [
        {
          role: "khanh_vy",
          kind: "award_item",
          seatId: r.seat.id,
          rank: r.rank,
          awardLabel: r.awardLabel,
          audioTrack: "6_NhacKhac/prize_award",
          playbackRate: r.playbackRate,
          pitchRate: r.pitchRate,
          pauseAfterMs: 0,
          text:
            r.seat.score <= 0 || r.seat.score === 5
              ? `Xin cảm ơn bạn ${name}${schoolClause} đã tham gia chương trình, chúc mừng bạn giành Giải Ba!`
              : `Xin chúc mừng Giải Ba của chương trình thuộc về bạn ${name}${schoolClause} với ${r.seat.score} điểm!`,
        },
      ];
    }

    const nameList = joinVietnameseNamesWithVa(thirdEntries.map((r) => r.seat.name));
    return [
      {
        role: "khanh_vy",
        kind: "award_item",
        rank: 3,
        awardLabel: "Đồng Giải Ba",
        audioTrack: "6_NhacKhac/prize_award",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 260,
        text: `Xin mời các bạn đồng Giải Ba của cuộc thi hôm nay bước lên bục vinh quang: ${nameList}!`,
      },
      {
        role: "ngoc_huy",
        kind: "award_item",
        rank: 3,
        awardLabel: "Đồng Giải Ba",
        audioTrack: "6_NhacKhac/prize_award",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 0,
        text: "Một tràng pháo tay thật lớn để chúc mừng thành tích đáng tự hào của các bạn!",
      },
    ];
  }

  if (tier === "second") {
    const secondIds = options?.tiers?.second;
    const secondEntries = secondIds
      ? secondIds
          .map((id) => rankings.find((r) => r.seat.id === id) || (byId.get(id) ? {
            seat: byId.get(id)!,
            rank: 2,
            position: 2,
            awardLabel: "Giải Nhì" as const,
            spokenAwardLabel: "Giải Nhì",
            audioTrack: "6_NhacKhac/summary_rank_2" as const,
            playbackRate: 1.0,
            pitchRate: 1.0,
          } : null))
          .filter((x): x is OlympiaRankedContestant => Boolean(x))
      : rankings.filter((r) => r.rank === 2);

    if (secondEntries.length === 0) return [];
    if (secondEntries.length === 1) {
      const r = secondEntries[0];
      const name = getContestantSpokenName(r.seat.name);
      const school = (r.seat.school || "").trim();
      const schoolClause = school ? `, đến từ ${normalizeVietnameseTTS(school)}` : "";
      return [
        {
          role: "ngoc_huy",
          kind: "award_item",
          seatId: r.seat.id,
          rank: 2,
          awardLabel: "Giải Nhì",
          audioTrack: "6_NhacKhac/prize_award",
          playbackRate: 1.0,
          pitchRate: 1.0,
          pauseAfterMs: 0,
          text:
            r.seat.score <= 0 || r.seat.score === 5
              ? `Và chủ nhân của Giải Nhì chung cuộc hôm nay xin cảm ơn bạn ${name}${schoolClause} đã tham gia chương trình, chúc mừng bạn!`
              : `Và chủ nhân của Giải Nhì chung cuộc hôm nay xin chúc mừng bạn ${name}${schoolClause}, đạt tổng số điểm ${r.seat.score} điểm!`,
        },
      ];
    }

    const nameList = joinVietnameseNamesWithVa(secondEntries.map((r) => r.seat.name));
    return [
      {
        role: "ngoc_huy",
        kind: "award_item",
        rank: 2,
        awardLabel: "Giải Nhì",
        audioTrack: "6_NhacKhac/prize_award",
        playbackRate: 1.0,
        pitchRate: 1.0,
        pauseAfterMs: 0,
        text: `Xin chúc mừng các bạn đồng Giải Nhì chung cuộc: ${nameList}!`,
      },
    ];
  }

  // tier === "first"
  const firstIds = options?.tiers?.first;
  const firstEntries = firstIds
    ? firstIds
        .map((id) => rankings.find((r) => r.seat.id === id) || (byId.get(id) ? {
          seat: byId.get(id)!,
          rank: 1,
          position: 1,
          awardLabel: "Quán quân" as const,
          spokenAwardLabel: "Quán quân",
          audioTrack: "6_NhacKhac/summary_rank_1" as const,
          playbackRate: 1.0,
          pitchRate: 1.0,
        } : null))
        .filter((x): x is OlympiaRankedContestant => Boolean(x))
    : rankings.filter((r) => r.rank === 1);

  if (firstEntries.length === 0) return [];
  const champ = firstEntries[0];
  const champName = getContestantSpokenName(champ.seat.name);
  const school = (champ.seat.school || "").trim();
  const schoolClause = school ? `, đến từ ${normalizeVietnameseTTS(school)}` : "";

  return [
    {
      role: "khanh_vy",
      kind: "award_item",
      seatId: champ.seat.id,
      rank: 1,
      awardLabel: "Quán quân",
      audioTrack: "6_NhacKhac/prize_award",
      playbackRate: 1.0,
      pitchRate: 1.0,
      pauseAfterMs: 350,
      text:
        champ.seat.score <= 0 || champ.seat.score === 5
          ? `Giây phút vinh quang nhất đã đến! Xin chúc mừng Quán quân của chúng ta hôm nay — bạn ${champName}${schoolClause}, xuất sắc giành chiến thắng chung cuộc!`
          : `Giây phút vinh quang nhất đã đến! Xin chúc mừng Quán quân của chúng ta hôm nay — bạn ${champName}${schoolClause}, xuất sắc giành chiến thắng với ${champ.seat.score} điểm!`,
    },
    {
      role: "ngoc_huy",
      kind: "award_item",
      seatId: champ.seat.id,
      rank: 1,
      awardLabel: "Quán quân",
      audioTrack: "6_NhacKhac/prize_award",
      playbackRate: 1.0,
      pitchRate: 1.0,
      pauseAfterMs: 0,
      text: `Xin mời bạn ${champName} bước lên bậc cao nhất của Bục Vinh Quang để đón nhận chiếc Vòng Nguyệt Quế danh giá!`,
    },
  ];
}

export function speakAwardTierAsync(
  tier: OlympiaAwardScriptTier,
  seats: ContestantScriptInput[],
  options?: {
    chpWinnerSeatId?: number | null;
    tiers?: { first: number[]; second: number[]; third: number[] };
    roomName?: string;
    variantIdx?: number;
    season?: string;
    baseRate?: number;
    preferServer?: boolean;
    engine?: "server" | "webspeech" | "auto";
    onEnd?: () => void;
  }
): Promise<boolean> {
  const segments = buildAwardTierScript(tier, seats, options);
  return speakDualMcScriptAsync(segments, {
    season: options?.season,
    baseRate: options?.baseRate,
    preferServer: options?.preferServer,
    engine: options?.engine,
    onEnd: options?.onEnd,
  });
}

export function speakAwardTier(
  tier: OlympiaAwardScriptTier,
  seats: ContestantScriptInput[],
  options?: Parameters<typeof speakAwardTierAsync>[2]
): void {
  void speakAwardTierAsync(tier, seats, options);
}

// ============================================================================
// 7. Buzzer Callouts, Interrupts, Hype Fillers, Explanations & Steal Variants
// ============================================================================

/**
 * Strips prefix tags (e.g. "Thí sinh ", "Ghế ", "Bạn ", "TS ") from contestant names
 * to produce clean personal names for broadcast vocalization.
 */
export function getContestantSpokenName(name: string): string {
  if (!name) return "";
  let clean = name.trim();
  clean = clean
    .replace(/^(?:(?:thí sinh|bạn)\s+|ts\.?\s+|ghế\s*\d*(?:\s*[:.\-]\s*|\s+))(?=.+)/i, "")
    .trim();
  return clean;
}

let lastBuzzedContestant: string | null = null;
let lastBuzzerCalloutVariant: string | null = null;

export function resetBuzzerTurnState(): void {
  lastBuzzedContestant = null;
  lastBuzzerCalloutVariant = null;
}

export function getLastBuzzedContestant(): string | null {
  return lastBuzzedContestant;
}

/**
 * Buzzer Callout Variations (R3 / F11):
 * - Non-consecutive: `<Tên>!`, `Xin mời <Tên>!`, `Mời <Tên>!`
 * - Consecutive: probabilistic blend between `Tiếp tục là <Tên>!` (~65%) and base variants (~35%)
 */
export function generateBuzzerCallout(
  name: string,
  isConsecutive: boolean = false,
  rng: () => number = Math.random,
  style: "broadcast" | "concise" = "concise"
): string {
  const cleanName = getContestantSpokenName(name);
  if (!cleanName) return "";

  const baseVariants =
    style === "broadcast"
      ? [
          `Vâng, chúng tôi đã nhận được tín hiệu từ ${cleanName}, xin mời bạn!`,
          `Tín hiệu chuông rất nhanh đến từ ${cleanName}, xin mời bạn!`,
          `Đã có tín hiệu từ ${cleanName}, câu trả lời của bạn là gì?`,
          `Xin mời ${cleanName}!`,
          `Rất nhanh, xin mời ${cleanName}!`,
        ]
      : [
          `${cleanName}!`,
          `Xin mời ${cleanName}!`,
          `Mời ${cleanName}!`,
        ];

  let picked: string;
  if (isConsecutive) {
    if (rng() < 0.65) {
      picked =
        style === "broadcast"
          ? `Tiếp tục là tín hiệu từ ${cleanName}, xin mời bạn!`
          : `Tiếp tục là ${cleanName}!`;
    } else {
      const idx = Math.floor(clamp(rng(), 0, 0.999999) * baseVariants.length);
      picked = baseVariants[idx];
    }
  } else {
    const candidates =
      baseVariants.length > 1 && lastBuzzerCalloutVariant && rng === Math.random
        ? baseVariants.filter((v) => v !== lastBuzzerCalloutVariant)
        : baseVariants;
    const idx = Math.floor(clamp(rng(), 0, 0.999999) * candidates.length);
    picked = candidates[idx];
  }

  lastBuzzerCalloutVariant = picked;
  return picked;
}

/**
 * Handle buzzer interrupt during question reading:
 * - Natural pause at word/phrase boundary (up to ~500ms reflex window)
 * - Co-host calls contestant name after ~500ms bell-to-callout timing
 */
export function handleBuzzerInterrupt(
  contestantName: string,
  options?: {
    readingHost?: MCRole;
    coHost?: MCRole;
    isConsecutive?: boolean;
    reflexPauseMs?: number;
    reflexStopMaxMs?: number;
    calloutStyle?: "broadcast" | "concise";
    season?: string;
    round?: string;
    turnIdx?: number;
    qIdx?: number;
    segIdx?: number;
    onEnd?: () => void;
  }
): void {
  cancelBuzzerInterrupt();

  if (!contestantName) return;

  const spokenKey = getContestantSpokenName(contestantName) || contestantName;
  const isConsecutive =
    options?.isConsecutive !== undefined
      ? options.isConsecutive
      : lastBuzzedContestant === spokenKey;
  lastBuzzedContestant = spokenKey;

  const effectiveDelayMs = Math.max(0, options?.reflexPauseMs ?? KD_CHP_POST_BELL_CALLOUT_MS);

  // Post-bell callout (~500ms default, ~180ms-320ms in rapid Khởi Động):
  // Let the reading MC keep speaking naturally up until the co-host calls the contestant's name,
  // then smoothly hand over to the co-host's buzzer callout without an abrupt dead silence.
  buzzerPauseTimer = setTimeout(() => {
    buzzerPauseTimer = null;
    smoothStopOlympiaTTS(25, 0);
    const callout = generateBuzzerCallout(
      contestantName,
      isConsecutive,
      Math.random,
      options?.calloutStyle ?? "broadcast"
    );
    const coHost =
      normalizeDualRole(options?.coHost) ||
      (options?.readingHost === "khanh_vy"
        ? "ngoc_huy"
        : options?.readingHost === "ngoc_huy"
        ? "khanh_vy"
        : resolveMCRole({
            round: options?.round,
            turnIdx: options?.turnIdx,
            qIdx: options?.qIdx,
            segIdx: options?.segIdx,
            segment: "buzzer",
          }));

    const isRapidKdBuzzer =
      options?.round === "khoiDong" &&
      /^(?:O13-21|O1[3-9]|O2[0-2])$/i.test(String(options?.season || ""));
    speakOlympiaTTS(callout, {
      role: coHost,
      segment: "buzzer",
      speedCategory: isRapidKdBuzzer ? "question" : options?.round === "khoiDong" ? "narration" : undefined,
      season: options?.season,
      round: options?.round,
      turnIdx: options?.turnIdx,
      qIdx: options?.qIdx,
      segIdx: options?.segIdx,
      onEnd: options?.onEnd,
    });
  }, effectiveDelayMs);
}

export const HYPE_FILLER_BANK: Record<HypeFillerCategory, string[]> = {
  streak: [
    "Một chuỗi trả lời chính xác liên tiếp quá ấn tượng!",
    "Phong độ cực kỳ ổn định và bản lĩnh!",
    "Liên tiếp ghi điểm với tốc độ đáng kinh ngạc!",
    "Sự tự tin đang lên rất cao trên bục thi đấu!",
  ],
  steal: [
    "Một pha cướp điểm vô cùng quyết đoán!",
    "Cơ hội đã được tận dụng một cách hoàn hảo!",
    "Tình huống bấm chuông giành quyền cực kỳ táo bạo!",
    "Cuộc rượt đuổi điểm số lại càng thêm hấp dẫn!",
  ],
  big_points: [
    "Điểm số vừa được nâng lên một bước tiến rất lớn!",
    "Một gói câu hỏi mang lại bứt phá ngoạn mục!",
    "Chiến thuật lựa chọn rất chính xác và hiệu quả!",
    "Số điểm cực kỳ quan trọng vào thời điểm then chốt!",
  ],
  dramatic: [
    "Không khí tại trường quay lúc này đang căng thẳng hơn bao giờ hết!",
    "Từng điểm số lúc này đều có thể xoay chuyển cục diện trận đấu!",
    "Một màn so tài quá kịch tính giữa các nhà leo núi!",
    "Cả bốn thí sinh đều đang bám đuổi nhau từng điểm một!",
  ],
  encouragement: [
    "Hãy hít thở thật sâu và giữ vững sự bình tĩnh cho những câu hỏi tiếp theo!",
    "Cơ hội phía trước vẫn còn rất rộng mở cho các bạn!",
    "Một nỗ lực rất đáng khen, hãy tiếp tục tự tin nhé!",
    "Cuộc đua vẫn còn dài, mọi điều bất ngờ đều có thể xảy ra!",
  ],
};

let lastHypeFiller: string | null = null;

export function pickHypeFiller(
  category: HypeFillerCategory = "dramatic",
  rng: () => number = Math.random
): string {
  const bank = HYPE_FILLER_BANK[category] || HYPE_FILLER_BANK.dramatic;
  const candidates =
    bank.length > 1 && lastHypeFiller && rng === Math.random
      ? bank.filter((line) => line !== lastHypeFiller)
      : bank;
  const idx = Math.floor(clamp(rng(), 0, 0.999999) * candidates.length);
  const picked = candidates[idx];
  lastHypeFiller = picked;
  return picked;
}

export function shouldTriggerAutoHypeFiller(
  ctx: {
    round: string;
    isCorrect: boolean;
    streak?: number;
    points?: number;
    hopeStar?: boolean;
    isSteal?: boolean;
    cooldownOk?: boolean;
  },
  rng: () => number = Math.random
): boolean {
  if (ctx.cooldownOk === false) return false;
  const qualified =
    (ctx.isCorrect && (ctx.streak ?? 0) >= 3) ||
    (ctx.round === "veDich" &&
      ctx.isCorrect &&
      ((ctx.points ?? 0) >= 30 || Boolean(ctx.hopeStar) || Boolean(ctx.isSteal)));
  if (!qualified) return false;
  return rng() < 0.65;
}

function normalizeComparisonText(raw: string): string {
  return (raw || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strictly data-grounded explanation builder (ZERO hallucination):
 * - Uses `explanation` if present and distinct from question/answer
 * - Uses `hint` ONLY when `round !== "vcnv"` (because `VcnvRowDef.hint` stores the row question!)
 *   and distinct from `questionText` / `answer`
 * - Returns `null` when no explanation data exists (unless `allowSafeFallback` is explicitly true)
 */
export function buildAnswerExplanation(input: {
  answer?: string;
  explanation?: string;
  hint?: string;
  questionText?: string;
  round?: string;
  allowSafeFallback?: boolean;
}): string | null {
  const normQ = normalizeComparisonText(input.questionText || "");
  const normA = normalizeComparisonText(input.answer || "");

  const exp = (input.explanation || "").trim();
  if (exp) {
    const normExp = normalizeComparisonText(exp);
    if (normExp && normExp !== normQ && normExp !== normA) {
      return normalizeVietnameseTTS(exp);
    }
  }

  const isVcnv = (input.round || "").toLowerCase() === "vcnv";
  const hint = (input.hint || "").trim();
  if (!isVcnv && hint) {
    const normHint = normalizeComparisonText(hint);
    if (normHint && normHint !== normQ && normHint !== normA) {
      return normalizeVietnameseTTS(hint);
    }
  }

  if (input.allowSafeFallback && input.answer?.trim()) {
    const summary = summarizeOlympiaAnswer(input.answer);
    if (summary) {
      return `Như vậy, đáp án chính xác của câu hỏi này là ${summary}.`;
    }
  }

  return null;
}

/**
 * Post-turn Khởi Động readout for items that have explicit data-grounded explanations.
 */
export function buildKhoiDongTurnExplanations(
  items: Array<{ q?: string; a: string; explanation?: string; hint?: string }>,
  maxItems: number = 2
): string | null {
  if (!items || items.length === 0) return null;
  const parts: string[] = [];
  for (const item of items) {
    if (parts.length >= maxItems) break;
    const exp = buildAnswerExplanation({
      answer: item.a,
      explanation: item.explanation,
      hint: item.hint,
      questionText: item.q,
      round: "khoiDong",
      allowSafeFallback: false,
    });
    if (exp) {
      const ansSummary = summarizeOlympiaAnswer(item.a);
      parts.push(
        ansSummary
          ? `Ở câu hỏi có đáp án ${ansSummary}: ${exp.replace(/[.!?]+$/, "")}.`
          : `${exp.replace(/[.!?]+$/, "")}.`
      );
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export const VE_DICH_STEAL_PROMPT_VARIANTS = [
  "Xin mời các bạn còn lại!",
  "Cơ hội bấm chuông dành cho các bạn còn lại, xin mời!",
  "Xin mời các bạn còn lại giành quyền trả lời!",
  "Mời các bạn còn lại bấm chuông giành quyền trả lời!",
  "Thời gian suy nghĩ đã hết, xin mời các bạn còn lại!",
] as const;

let lastStealPrompt: string | null = null;

export function generateVeDichStealPrompt(rng: () => number = Math.random): string {
  const candidates =
    VE_DICH_STEAL_PROMPT_VARIANTS.length > 1 && lastStealPrompt && rng === Math.random
      ? VE_DICH_STEAL_PROMPT_VARIANTS.filter((v) => v !== lastStealPrompt)
      : [...VE_DICH_STEAL_PROMPT_VARIANTS];
  const idx = Math.floor(clamp(rng(), 0, 0.999999) * candidates.length);
  const picked = candidates[idx];
  lastStealPrompt = picked;
  return picked;
}

/**
 * Về Đích manual steal invitation trigger (Host button only — never auto-fired on timeout).
 */
export function speakHostStealCall(options?: SpeakTTSOptions): void {
  const text = generateVeDichStealPrompt();
  const role =
    normalizeDualRole(options?.role) ||
    (options?.turnIdx != null
      ? resolveTurnHosts("veDich", options.turnIdx).coHost
      : "khanh_vy");
  speakOlympiaTTS(text, {
    ...options,
    segment: "steal_callout",
    role,
    round: "veDich",
  });
}

/**
 * Schedules a dramatic 2.0s - 3.0s delay before calling the contestant who buzzed to steal in Về Đích.
 */
export function scheduleDramaticStealCall(
  stealerName: string,
  options?: {
    dramaticDelayMs?: number;
    isConsecutive?: boolean;
    role?: MCRole;
    turnIdx?: number;
    season?: string;
    onEnd?: () => void;
  }
): void {
  cancelDramaticStealCall();

  const delayMs = options?.dramaticDelayMs ?? VE_DICH_DRAMATIC_STEAL_DELAY_MS;
  const spokenKey = getContestantSpokenName(stealerName) || stealerName;
  const isConsecutive =
    options?.isConsecutive !== undefined
      ? options.isConsecutive
      : lastBuzzedContestant === spokenKey;
  lastBuzzedContestant = spokenKey;

  dramaticStealTimer = setTimeout(() => {
    dramaticStealTimer = null;
    const callout = generateBuzzerCallout(stealerName, isConsecutive);
    const resolvedRole =
      normalizeDualRole(options?.role) ||
      (options?.turnIdx != null
        ? resolveTurnHosts("veDich", options.turnIdx).coHost
        : "ngoc_huy");
    speakOlympiaTTS(callout, {
      role: resolvedRole,
      segment: "steal_callout",
      season: options?.season,
      round: "veDich",
      turnIdx: options?.turnIdx,
      onEnd: options?.onEnd,
    });
  }, delayMs);
}

// ============================================================================
// 8. VCNV/TT Grouping, Spelling Error Detection & TT Speed Callouts
// ============================================================================

export function removeVietnameseAccents(str: string): string {
  if (!str) return "";
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function computeLevenshteinDistance(a: string, b: string): number {
  const an = a.length;
  const bn = b.length;
  if (an === 0) return bn;
  if (bn === 0) return an;
  const matrix: number[][] = [];
  for (let i = 0; i <= bn; i++) matrix[i] = [i];
  for (let j = 0; j <= an; j++) matrix[0][j] = j;

  for (let i = 1; i <= bn; i++) {
    for (let j = 1; j <= an; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }
  return matrix[bn][an];
}

/**
 * Diacritic-preserving normalization for grouping answers in VCNV and Tăng Tốc:
 * - NFC + lowercase
 * - Normalizes punctuation & whitespace while preserving Vietnamese accents, decimals (9.8), and fractions (1/2)
 */
export function normalizeAnswerForGrouping(raw: string): string {
  if (!raw) return "";
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/[,;:!?'"“”‘’()_]/g, " ")
    .replace(/(?<!\d)\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTargetAnswerCandidates(targetAnswer?: string): string[] {
  const raw = (targetAnswer || "").trim();
  if (!raw) return [];

  const candidates = new Set<string>();
  const cleanedRaw = raw.replace(/\(\s*\d+\s*(điểm|chữ cái|ký tự|giây)\s*\)/gi, "").trim();

  // Extract parenthetical alternate forms like "(hoặc CH4)" or "(Sài Gòn)"
  const parenRegex = /\(([^()]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = parenRegex.exec(cleanedRaw)) !== null) {
    const inner = m[1].replace(/^(?:hoặc|hay|or|tức|viết tắt:?)\s+/i, "").trim();
    if (inner && !/^\d+\s*(điểm|chữ cái|ký tự|giây)$/i.test(inner)) {
      candidates.add(inner);
    }
  }

  const baseWithoutParens = cleanedRaw.replace(/\([^()]*\)/g, "").trim();
  const splitSources = [baseWithoutParens, ...Array.from(candidates)];
  for (const src of splitSources) {
    if (!src) continue;
    for (const part of src.split(/\s*[;|]\s*|\s+\/\s+/)) {
      const trimmed = part.trim();
      if (trimmed) candidates.add(trimmed);
    }
  }
  if (baseWithoutParens) candidates.add(baseWithoutParens);
  return Array.from(candidates);
}

const VALID_ALPHA_DIGIT_PATTERN =
  /^(?:[A-Z][a-z]?\d+(?:[A-Z][a-z]?\d*)*|(?:O|VTV|G|K|N|Q|U)\d{1,3}|\d+[A-Za-z]|[A-Za-z]+\s+\d{1,4})$/;

const CHEMICAL_FORMULA_RE =
  /^(?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*|\[(?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+\]\d*){1,10}(?:[·.]\d*(?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*){1,6})*(?:[+-]\d*|\^\d*[+-])?$/;

const KNOWN_VALID_ACRONYMS = new Set([
  ...VI_ABBREVIATION_TABLE.map(([abbr]) => abbr),
  "GS",
  "THPT",
  "THCS",
  "TPHCM",
  "ĐTV",
  "NBTV",
  "QRT",
  "PTNK",
  "KHTN",
  "KHXH",
  "XHNV",
  "BKHN",
  "CNTT",
  "UBND",
  "ĐHQG",
  "ĐHBK",
  "ĐHSP",
  "ĐH",
  "CĐ",
  "VTV",
  "VTV3",
  "VCNV",
  "CNV",
  "UNESCO",
  "ASEAN",
  "WHO",
  "WTO",
  "NATO",
  "NASA",
  "COVID",
  "DNA",
  "RNA",
  "ATP",
  "GDP",
  "GNP",
  "HTTP",
  "HTTPS",
  "HTML",
  "CSS",
  "CPU",
  "RAM",
  "URL",
  "USB",
  "TNT",
  "III",
  "VIII",
  "XIII",
  "XVIII",
]);

const DOTTED_ABBR_RE = /^(?:\p{Lu}\.){1,7}\p{Lu}\.?$/u;
const UPPER_CONSONANT_ABBR_RE = /^[BCDĐFGHJKLMNPQRSTVWXZ0-9]{2,5}$/u;

const KNOWN_DOUBLED_CONSONANT_NAMES = new Set([
  "gauss",
  "glenn",
  "planck",
  "higgs",
  "mann",
  "watt",
  "bell",
  "cross",
  "kirchhoff",
  "riemann",
  "boltzmann",
  "schumann",
  "neumann",
  "hoffmann",
  "grimm",
  "bonn",
  "tallinn",
  "webb",
  "bragg",
  "kerr",
  "carr",
  "jazz",
  "buzz",
  "finn",
  "hoff",
  "cliff",
  "staff",
  "buff",
  "krupp",
]);

function countAdjacentDoubledLetters(s: string): number {
  let count = 0;
  for (let i = 1; i < s.length; i++) {
    if (s[i] === s[i - 1] && /[a-z]/i.test(s[i])) {
      count++;
    }
  }
  return count;
}

function isDistinctRealAnswerPair(normSub: string, normCand: string): boolean {
  if (countAdjacentDoubledLetters(normSub) > countAdjacentDoubledLetters(normCand)) {
    return false;
  }
  const subTokens = normSub.split(/\s+/).filter(Boolean);
  const candTokens = normCand.split(/\s+/).filter(Boolean);
  if (subTokens.length === 0 || subTokens.length !== candTokens.length) {
    return false;
  }
  let diffIdx = -1;
  for (let i = 0; i < subTokens.length; i++) {
    if (subTokens[i] !== candTokens[i]) {
      if (diffIdx !== -1) return false;
      diffIdx = i;
    }
  }
  if (diffIdx === -1) return false;
  const sTok = subTokens[diffIdx];
  const cTok = candTokens[diffIdx];
  const tokDist = computeLevenshteinDistance(sTok, cTok);
  const tokMaxLen = Math.max(sTok.length, cTok.length);
  return tokMaxLen > 0 && tokDist / tokMaxLen >= 0.5;
}

/**
 * Detects whether a submitted answer is a typo/spelling error or meaningless gibberish:
 * - Preserves exemptions for numbers, number+units, 2-5 char ALL-CAPS acronyms, chemical formulas, and distinct wrong real words
 * - Checks target alternates (e.g. "Methane (hoặc CH4)")
 * - Catches keyboard mashes, 3+ repeated identical letters (except Roman III), stray symbols,
 *   awkward digit-in-word typos ("Qu4ng"), awkward doubled endings ("nn", "hh"), diacritic omission, and Levenshtein distance
 */
export function detectSpellingError(
  submission: string,
  targetAnswer?: string
): {
  isError: boolean;
  reason?: "diacritic" | "distance" | "gibberish";
} {
  const cleanSub = (submission || "").trim();
  if (!cleanSub) return { isError: false };

  const targetCandidates = extractTargetAnswerCandidates(targetAnswer);
  const subNormGroup = normalizeAnswerForGrouping(cleanSub);

  // 1. Exact case-insensitive / grouping-normalized match against any target candidate is valid
  for (const cand of targetCandidates) {
    if (
      cleanSub.toLowerCase() === cand.toLowerCase() ||
      (subNormGroup && subNormGroup === normalizeAnswerForGrouping(cand))
    ) {
      return { isError: false };
    }
  }

  // 2. Numeric, mathematical, or symbolic expressions are never spelling errors
  if (/^[\d\s.,/%+-]+$/.test(cleanSub)) {
    return { isError: false };
  }

  // 2b. Number + unit expressions (e.g. "120 km/h", "25 °C")
  if (
    /^[+-]?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?\s*(?:km\/h|m\/s|cm\/s|mm\/s|rad\/s|kg\/m3|g\/cm3|km|cm|mm|dm|nm|um|kg|mg|ml|dl|cl|kHz|MHz|GHz|Hz|mol|kcal|cal|kWh|Wh|kW|MW|mA|kV|mV|°\s*[CFK]|[mgschlNVAWJPK%])$/i.test(
      cleanSub
    )
  ) {
    return { isError: false };
  }

  // 3. Keyboard row mashes (checked before acronym exemptions so "QWRT"/"QWRTY" are always caught)
  if (
    /(?:asdf|sdfg|dfgh|fghj|ghjk|hjkl|lkjh|qwer|wert|erty|rtyu|tyui|yuiop|uiop|poiu|zxcv|xcvb|cvbn|vbnm|mnbv|qwrt|wrty|rewq)/i.test(
      cleanSub
    )
  ) {
    return { isError: true, reason: "gibberish" };
  }

  // 3e. 3+ consecutive identical letters (excluding Roman numerals), checked before acronym exemptions so "KKK" is caught
  if (
    !/^(?:III|VIII|XIII|XVIII)$/i.test(cleanSub) &&
    /([a-zA-Z\u00C0-\u1EF9])\1\1/i.test(cleanSub)
  ) {
    return { isError: true, reason: "gibberish" };
  }

  // 3b. Valid uppercase/dotted/consonant-only acronyms and chemical formulas (including on Vietnamese targets)
  const compactUpperSub = cleanSub === cleanSub.toUpperCase() ? cleanSub.replace(/[.\s]+/g, "") : "";
  if (
    (/^[A-Z0-9]{2,5}$/.test(cleanSub) &&
      (targetCandidates.length === 0 ||
        targetCandidates.every((c) => /^[A-Z0-9\s-]+$/.test(c)))) ||
    /^tp\.?\s*hcm$/i.test(cleanSub) ||
    (cleanSub === cleanSub.toUpperCase() &&
      (KNOWN_VALID_ACRONYMS.has(cleanSub) || KNOWN_VALID_ACRONYMS.has(compactUpperSub))) ||
    DOTTED_ABBR_RE.test(cleanSub) ||
    (UPPER_CONSONANT_ABBR_RE.test(cleanSub) &&
      /[BCDĐFGHJKLMNPQRSTVWXZ]/u.test(cleanSub)) ||
    (CHEMICAL_FORMULA_RE.test(cleanSub) && /\d/.test(cleanSub))
  ) {
    return { isError: false };
  }

  // 3c. Stray non-math symbols embedded inside words or pure symbol strings
  if (
    /^[^\p{L}\p{N}]+$/u.test(cleanSub) ||
    /[a-zA-Z\u00C0-\u1EF9][@#$%^&*_+=~`<>\\|][a-zA-Z\u00C0-\u1EF9]/.test(cleanSub)
  ) {
    return { isError: true, reason: "gibberish" };
  }

  // 3d. Awkward digits mixed inside words (e.g. "Qu4ng", "H4 Nội"), excluding valid formulas/models
  const subWords = cleanSub.split(/\s+/).filter(Boolean);
  for (const w of subWords) {
    if (
      /[a-zA-Z\u00C0-\u1EF9]/.test(w) &&
      /\d/.test(w) &&
      !VALID_ALPHA_DIGIT_PATTERN.test(w) &&
      !CHEMICAL_FORMULA_RE.test(w) &&
      !/^\d+(?:st|nd|rd|th)$/i.test(w)
    ) {
      return { isError: true, reason: "gibberish" };
    }
  }

  // 4. Consonant mash / vowel-less gibberish / 5+ consecutive consonants
  const hasLetters = /[a-zA-Z\u00C0-\u1EF9]/i.test(cleanSub);
  const hasVowels =
    /[aeiouyáàảãạâấầẩẫậăắằẳẵặéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ]/i.test(
      cleanSub
    );
  const hasLongConsonantCluster = /[bcdfghjklmnpqrstvwxz]{5,}/i.test(cleanSub);
  if ((hasLetters && cleanSub.length >= 3 && !hasVowels) || hasLongConsonantCluster) {
    return { isError: true, reason: "gibberish" };
  }

  // 4b. Doubled consonant endings on Vietnamese words (e.g. "quann", "nguyenn", "hocc"), exempting known proper names
  const hasAwkwardDoubledEnding = subWords.some((w) => {
    const wClean = w.replace(/[.,!?;:]+$/g, "");
    if (!wClean || KNOWN_DOUBLED_CONSONANT_NAMES.has(wClean.toLowerCase())) {
      return false;
    }
    return /(?:bb|cc|dd|ff|gg|hh|jj|kk|mm|nn|pp|qq|rr|vv|ww|xx|zz)$/i.test(wClean);
  });
  if (hasAwkwardDoubledEnding && targetCandidates.length === 0) {
    return { isError: true, reason: "distance" };
  }

  if (targetCandidates.length === 0) return { isError: false };

  const normSub = removeVietnameseAccents(cleanSub);
  let hasCloseTypo = false;

  for (const cand of targetCandidates) {
    const normCand = removeVietnameseAccents(cand);
    if (normSub === normCand && cleanSub.toLowerCase() !== cand.toLowerCase()) {
      return { isError: true, reason: "diacritic" };
    }
    const dist = computeLevenshteinDistance(normSub, normCand);
    const isWithinThreshold =
      (dist > 0 && dist <= 2 && normCand.length >= 4) ||
      (dist === 1 && normCand.length === 3);
    if (isWithinThreshold && !isDistinctRealAnswerPair(normSub, normCand)) {
      hasCloseTypo = true;
    }
  }

  if (hasCloseTypo) {
    return { isError: true, reason: "distance" };
  }

  return { isError: false };
}

/**
 * Groups contestant answers for VCNV and Tăng Tốc commentary:
 * - Diacritic-aware normalization groups matching answers
 * - No-answer submissions are grouped
 * - Spelling errors are grouped together under "__SPELLING_ERROR__"
 */
export function groupContestantAnswers(
  submissions: ContestantSubmissionItem[],
  targetAnswer?: string
): GroupedAnswerItem[] {
  const groups: Map<string, GroupedAnswerItem> = new Map();

  for (const item of submissions) {
    const raw = (item.answer || "").trim();
    const cleanName = getContestantSpokenName(item.name);
    const isNoAnswer = !raw || Boolean(item.noAnswer);

    if (isNoAnswer) {
      const key = "__NO_ANSWER__";
      if (!groups.has(key)) {
        groups.set(key, {
          normalizedAnswer: "",
          displayAnswer: "",
          contestantNames: [cleanName],
          isSpellingError: false,
          isNoAnswer: true,
          minMs: item.ms,
        });
      } else {
        groups.get(key)!.contestantNames.push(cleanName);
      }
      continue;
    }

    const spelling = detectSpellingError(raw, targetAnswer);
    if (spelling.isError) {
      const key = "__SPELLING_ERROR__";
      if (!groups.has(key)) {
        groups.set(key, {
          normalizedAnswer: "__spelling_error__",
          displayAnswer: raw,
          contestantNames: [cleanName],
          isSpellingError: true,
          isNoAnswer: false,
          minMs: item.ms,
        });
      } else {
        const g = groups.get(key)!;
        g.contestantNames.push(cleanName);
        if (item.ms != null && (g.minMs == null || item.ms < g.minMs)) {
          g.minMs = item.ms;
        }
      }
      continue;
    }

    const norm = normalizeAnswerForGrouping(raw) || raw.toLowerCase();
    if (!groups.has(norm)) {
      groups.set(norm, {
        normalizedAnswer: norm,
        displayAnswer: raw,
        contestantNames: [cleanName],
        isSpellingError: false,
        isNoAnswer: false,
        minMs: item.ms,
      });
    } else {
      const g = groups.get(norm)!;
      g.contestantNames.push(cleanName);
      if (item.ms != null && (g.minMs == null || item.ms < g.minMs)) {
        g.minMs = item.ms;
      }
    }
  }

  return Array.from(groups.values());
}

/**
 * Generates spoken commentary for grouped answers in VCNV and Tăng Tốc.
 */
export function generateGroupedAnswerCommentary(
  groups: GroupedAnswerItem[],
  options?: { round?: string; totalContestants?: number; variantSeed?: number }
): string {
  if (!groups || groups.length === 0) return "";
  const total = options?.totalContestants ?? 4;
  const noAnswerCount = groups
    .filter((g) => g.isNoAnswer)
    .reduce((acc, g) => acc + g.contestantNames.length, 0);
  const answeredGroups = groups.filter((g) => !g.isNoAnswer);

  // If nobody submitted an answer, keep it brief instead of listing every contestant.
  if (answeredGroups.length === 0) {
    return "Các thí sinh đều chưa đưa ra câu trả lời.";
  }

  // Fast-path: all answering contestants (excluding those with no answer) share one answer.
  if (answeredGroups.length === 1) {
    const only = answeredGroups[0];
    if (only.isSpellingError) {
      if (noAnswerCount === 0 && only.contestantNames.length >= total) {
        return `Cả ${total} bạn đều viết sai chính tả.`;
      }
      if (only.contestantNames.length === 1) {
        return `Duy nhất bạn ${only.contestantNames[0]} đưa ra câu trả lời nhưng viết sai chính tả.`;
      }
      return "Các bạn còn lại đều viết sai chính tả.";
    }
    const spokenAnswer = summarizeOlympiaAnswer(only.displayAnswer);
    if (noAnswerCount === 0 && only.contestantNames.length >= total) {
      return `Cả ${total} bạn cùng có đáp án là ${spokenAnswer}.`;
    }
    if (only.contestantNames.length === 1) {
      return `Duy nhất bạn ${only.contestantNames[0]} đưa ra đáp án là ${spokenAnswer}.`;
    }
    return `Các bạn còn lại đều có chung đáp án là ${spokenAnswer}.`;
  }

  // Multiple distinct answers: announce how many distinct answers were submitted, then list each group.
  const distinctCount = answeredGroups.length;
  const seed = Math.abs(options?.variantSeed ?? distinctCount) % 3;
  const intros = [
    `Có ${distinctCount} đáp án khác nhau được đưa ra.`,
    `Chúng ta có ${distinctCount} phương án trả lời khác nhau từ các thí sinh.`,
    `Các thí sinh đã gửi về ${distinctCount} đáp án khác nhau ở câu hỏi này.`,
  ];
  const parts: string[] = [intros[seed]];

  for (let i = 0; i < answeredGroups.length; i++) {
    const g = answeredGroups[i];
    const nameList = g.contestantNames.join(", ");
    if (g.isSpellingError) {
      if (g.contestantNames.length === 1) {
        parts.push(`Bạn ${nameList} viết sai chính tả.`);
      } else {
        parts.push(`Các bạn ${nameList} viết sai chính tả.`);
      }
    } else {
      const spokenAnswer = summarizeOlympiaAnswer(g.displayAnswer);
      if (g.contestantNames.length > 1) {
        const multiVariants = [
          `Các bạn ${nameList} cùng có đáp án là ${spokenAnswer}.`,
          `Cùng lựa chọn ${spokenAnswer} là các bạn ${nameList}.`,
          `Các bạn ${nameList} đều đưa ra phương án ${spokenAnswer}.`,
        ];
        parts.push(multiVariants[(i + seed) % multiVariants.length]);
      } else {
        const singleVariants = [
          `Bạn ${nameList} có đáp án là ${spokenAnswer}.`,
          `Phương án của bạn ${nameList} là ${spokenAnswer}.`,
          `Trong khi đó, bạn ${nameList} trả lời ${spokenAnswer}.`,
          `Còn bạn ${nameList} chọn ${spokenAnswer}.`,
        ];
        const variantIdx = options?.variantSeed == null ? 0 : (i + seed) % singleVariants.length;
        parts.push(singleVariants[variantIdx]);
      }
    }
  }

  return parts.join(" ");
}

/**
 * Generates Tăng Tốc speed commentary for special cases:
 * - Fast reaction time (< 2.0s / 2000ms)
 * - Identical response times between >= 2 contestants
 * - >= 2 contestants sharing the fastest normalized answer
 */
export function generateTangTocTimeCallout(
  submissions: ContestantSubmissionItem[],
  _targetAnswer?: string
): string | null {
  if (!submissions || submissions.length === 0) return null;
  const validSubs = submissions
    .filter((s) => s.ms != null && s.ms > 0 && !s.noAnswer && s.answer?.trim())
    .sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity));
  if (validSubs.length === 0) return null;

  const callouts: string[] = [];

  // 1. Fast answers (< 2.0s) — group cleanly when multiple contestants answer under 2.0s
  const fastSubs = validSubs.filter((s) => s.ms! < 2000);
  if (fastSubs.length === 1) {
    const cleanName = getContestantSpokenName(fastSubs[0].name);
    const secStr = (fastSubs[0].ms! / 1000).toFixed(2);
    callouts.push(`Bạn ${cleanName} trả lời rất nhanh, chỉ ${secStr} giây!`);
  } else if (fastSubs.length >= 2) {
    const items = fastSubs.map((fs) => {
      const cleanName = getContestantSpokenName(fs.name);
      const secStr = (fs.ms! / 1000).toFixed(2);
      return `bạn ${cleanName} (${secStr} giây)`;
    });
    const joined =
      items.length === 2
        ? `${items[0]} và ${items[1]}`
        : `${items.slice(0, -1).join(", ")} và ${items[items.length - 1]}`;
    callouts.push(`Các thí sinh trả lời rất nhanh dưới 2 giây gồm ${joined}!`);
  }

  // 2. Identical response times (canonical 0.01s centisecond bucket matching .toFixed(2))
  const timeBuckets: Map<number, string[]> = new Map();
  for (const s of validSubs) {
    const roundedTime = tangTocCentiseconds(s.ms!) * 10;
    const cleanName = getContestantSpokenName(s.name);
    if (!timeBuckets.has(roundedTime)) {
      timeBuckets.set(roundedTime, [cleanName]);
    } else {
      timeBuckets.get(roundedTime)!.push(cleanName);
    }
  }

  const tiedBucketNames = new Set<string>();
  for (const [timeMs, names] of timeBuckets.entries()) {
    if (names.length >= 2) {
      names.forEach((n) => tiedBucketNames.add(n));
      const secStr = (timeMs / 1000).toFixed(2);
      if (names.length === 2) {
        callouts.push(
          `Hai bạn ${names[0]} và ${names[1]} có cùng thời gian trả lời là ${secStr} giây!`
        );
      } else {
        callouts.push(
          `Các bạn ${names.join(", ")} có cùng thời gian trả lời là ${secStr} giây!`
        );
      }
    }
  }

  // 3. >= 2 contestants sharing the fastest normalized answer (when not already covered by <2s or identical time)
  const fastestSub = validSubs[0];
  const fastestNorm = normalizeAnswerForGrouping(fastestSub.answer);
  if (fastestNorm) {
    const fastestAnsGroup = validSubs.filter(
      (s) => normalizeAnswerForGrouping(s.answer) === fastestNorm
    );
    const allAlreadyTiedTime = fastestAnsGroup.every((s) =>
      tiedBucketNames.has(getContestantSpokenName(s.name))
    );
    if (fastestAnsGroup.length >= 2 && fastestSub.ms! >= 2000 && !allAlreadyTiedTime) {
      const firstName = getContestantSpokenName(fastestAnsGroup[0].name);
      const firstSec = (fastestAnsGroup[0].ms! / 1000).toFixed(2);
      const secondName = getContestantSpokenName(fastestAnsGroup[1].name);
      const secondSec = (fastestAnsGroup[1].ms! / 1000).toFixed(2);
      const ansSummary = summarizeOlympiaAnswer(fastestSub.answer);
      callouts.push(
        `Trong nhóm có đáp án ${ansSummary}, bạn ${firstName} trả lời nhanh nhất với ${firstSec} giây, tiếp theo là bạn ${secondName} với ${secondSec} giây!`
      );
    }
  }

  if (callouts.length === 0) return null;
  return callouts.join(" ");
}

// ============================================================================
// 9. VCNV CNV Bells & Verdicts (Batch + Individual Random-Role)
// ============================================================================

export function generateCnvBellsAnnouncement(contestantNames: string[]): string {
  if (!contestantNames || contestantNames.length === 0) return "";
  const cleanNames = contestantNames.map(getContestantSpokenName);
  if (cleanNames.length === 1) {
    return `Tín hiệu chuông xin trả lời Chướng ngại vật từ bạn ${cleanNames[0]}.`;
  }
  return `Tín hiệu chuông xin trả lời Chướng ngại vật từ bạn ${cleanNames[0]}, tiếp theo là ${cleanNames
    .slice(1)
    .join(", ")}.`;
}

export interface VcnvBellStakesInput {
  botName: string;
  spokenKeyword: string;
  currentScore: number;
  leaderScore: number;
  cnvPoints: number;
  totalPendingBells: number;
  otherBellNames?: string[];
  matchingEarlierName?: string | null;
  remainingActiveAfterWrong?: number;
  isEarlyBuzz?: boolean;
  seed?: number;
}

/**
 * Generates authentic VTV3 Olympia MC situation/stakes commentary for VCNV CNV bell attempts:
 * - What happens if correct (+cnvPoints, taking the lead / extending the lead / closing the gap)
 * - What happens if wrong (eliminated from VCNV, opening the opportunity for next bell or remaining seats)
 * - Shared unjudged keyword priority note when two contestants answer the exact same CNV keyword.
 */
export function buildVcnvBellStakesAnalysis(opts: VcnvBellStakesInput): string {
  const name = String(opts.botName || "Thí sinh").trim();
  const kw = String(opts.spokenKeyword || "").trim().toUpperCase();
  const pts = Math.max(10, Math.round(opts.cnvPoints || 40));
  const cur = Math.round(opts.currentScore || 0);
  const projected = cur + pts;
  const leader = Math.round(opts.leaderScore || 0);
  const others = (opts.otherBellNames || []).filter(Boolean);
  const idx = Math.abs(Math.floor(opts.seed ?? 0));

  const winOutcome =
    cur >= leader && leader > 0
      ? `giành trọn ${pts} điểm, nâng tổng điểm lên ${projected} và củng cố vững chắc ngôi vị dẫn đầu`
      : projected > leader
      ? `giành thêm ${pts} điểm, đạt ${projected} điểm và bứt phá vươn lên dẫn đầu đoàn leo núi`
      : projected === leader && leader > 0
      ? `giành thêm ${pts} điểm để san bằng điểm số ${projected} với vị trí dẫn đầu`
      : `mang về ${pts} điểm quý giá, nâng quỹ điểm lên ${projected} và thu hẹp đáng kể khoảng cách`;

  const wrongOutcome =
    others.length > 0
      ? `sẽ phải dừng cuộc chơi tại Vượt chướng ngại vật, đồng thời mở ra cơ hội cho ${others.slice(0, 2).join(" và ")}`
      : (opts.remainingActiveAfterWrong ?? 1) > 0
      ? `sẽ mất quyền thi tiếp phần Vượt chướng ngại vật và nhường cơ hội lại cho các thí sinh còn lại`
      : `sẽ khép lại phần thi Vượt chướng ngại vật mà chưa ai tìm ra từ khóa`;

  if (opts.matchingEarlierName) {
    return `Như vậy cả bạn ${opts.matchingEarlierName} và bạn ${name} đều có chung đáp án là ${kw}! Theo luật chơi, nếu đây là Chướng ngại vật của chương trình thì ${pts} điểm sẽ thuộc về bạn ${opts.matchingEarlierName} nhờ tín hiệu chuông nhanh hơn; còn nếu chưa chính xác, cả hai bạn sẽ cùng dừng cuộc chơi tại vòng thi này.`;
  }

  const templates = opts.isEarlyBuzz
    ? [
        `Một pha bấm chuông cực kỳ táo bạo từ bạn ${name}! Nếu ${kw} là đáp án đúng, bạn sẽ ${winOutcome}; ngược lại, bạn ${wrongOutcome}. Hãy cùng chờ xem!`,
        `Với đáp án ${kw} ngay khi dữ kiện còn rất ít, nếu chính xác bạn ${name} sẽ ${winOutcome}, nhưng nếu sai bạn ${wrongOutcome}!`,
      ]
    : [
        `Nếu ${kw} chính xác, bạn ${name} sẽ ${winOutcome}; còn nếu chưa đúng, bạn ${wrongOutcome}. Chúng ta hãy cùng kiểm tra đáp án của chương trình!`,
        `Tình thế đang rất kịch tính! Đúng với ${kw}, bạn ${name} sẽ ${winOutcome}; nhưng nếu sai, bạn ${wrongOutcome}!`,
      ];

  return templates[idx % templates.length].replace(/\s+/g, " ").trim();
}

export function generateSingleCnvBellAnnouncement(
  contestantName: string,
  rng: () => number = Math.random
): string {
  const cleanName = getContestantSpokenName(contestantName);
  if (!cleanName) return "";
  const variants = [
    `Tín hiệu chuông xin trả lời Chướng ngại vật từ bạn ${cleanName}!`,
    `Bạn ${cleanName} đã bấm chuông xin trả lời Chướng ngại vật!`,
  ];
  return variants[Math.floor(clamp(rng(), 0, 0.999999) * variants.length)];
}

export function speakCnvBells(contestantNames: string[], options?: SpeakTTSOptions): void {
  const text = generateCnvBellsAnnouncement(contestantNames);
  if (!text) return;
  speakOlympiaTTS(text, {
    ...options,
    segment: "cnv_bell",
    role: options?.role || (options?.rowIdx !== undefined ? undefined : "ngoc_huy"),
  });
}

export function speakCnvBellIndividual(
  contestantName: string,
  options?: SpeakTTSOptions
): void {
  const text = generateSingleCnvBellAnnouncement(contestantName);
  if (!text) return;
  const role =
    options?.role && options.role !== "auto" ? options.role : pickRandomMCRole();
  speakOlympiaTTS(text, {
    ...options,
    segment: "cnv_bell",
    role,
  });
}

export async function speakCnvBellsQueue(
  contestantNames: string[],
  options?: SpeakTTSOptions
): Promise<boolean> {
  if (!contestantNames || contestantNames.length === 0) return false;
  for (const name of contestantNames) {
    const text = generateSingleCnvBellAnnouncement(name);
    if (!text) continue;
    const role =
      options?.role && options.role !== "auto" ? options.role : pickRandomMCRole();
    const ok = await speakOlympiaTTSAsync(text, {
      ...options,
      segment: "cnv_bell",
      role,
    });
    if (!ok) return false;
  }
  options?.onEnd?.();
  return true;
}

/**
 * Spoken line for CNV correct or incorrect (supports single or multiple eliminated contestants).
 */
export function formatCnvVerdictSpoken(
  isCorrect: boolean,
  contestantNameOrNames: string | string[],
  keyword?: string,
  pointsAwarded?: number
): string {
  const names = Array.isArray(contestantNameOrNames)
    ? contestantNameOrNames.map(getContestantSpokenName).filter(Boolean)
    : [getContestantSpokenName(contestantNameOrNames)].filter(Boolean);

  if (isCorrect) {
    const cleanName = names[0] || "bạn";
    const kw = keyword ? summarizeOlympiaAnswer(keyword) : "";
    const ptsText =
      typeof pointsAwarded === "number" && pointsAwarded > 0
        ? ` Bạn ${cleanName} xuất sắc ghi thêm ${pointsAwarded} điểm!`
        : "";
    return `Chúc mừng bạn ${cleanName} đã trả lời chính xác Chướng ngại vật! ${
      kw ? `Từ khóa là: ${kw}!` : ""
    }${ptsText}`.trim();
  }

  if (names.length >= 2) {
    return `Rất tiếc các câu trả lời chưa chính xác. Các bạn ${names.join(
      ", "
    )} đều đã bỏ lỡ cơ hội và dừng lại tại đây. Các bạn còn lại tiếp tục phần thi Vượt chướng ngại vật.`;
  }
  const cleanName = names[0] || "bạn";
  return `Rất tiếc câu trả lời chưa chính xác. Bạn ${cleanName} mất quyền chơi phần thi Vượt chướng ngại vật. Các bạn còn lại tiếp tục phần thi.`;
}

export function speakVcnvCorrect(
  contestantName: string,
  keyword: string,
  onEnd?: () => void,
  options?: SpeakTTSOptions
): void {
  const text = formatCnvVerdictSpoken(true, contestantName, keyword);
  const role =
    options?.role && options.role !== "auto" ? options.role : pickRandomMCRole();
  speakOlympiaTTS(text, {
    ...options,
    segment: "cnv_congratulate",
    role,
    onEnd,
  });
}

export function speakVcnvElimination(
  contestantNameOrNames: string | string[],
  onEnd?: () => void,
  options?: SpeakTTSOptions
): void {
  const text = formatCnvVerdictSpoken(false, contestantNameOrNames);
  const role =
    options?.role && options.role !== "auto" ? options.role : pickRandomMCRole();
  speakOlympiaTTS(text, {
    ...options,
    segment: "cnv_elimination",
    role,
    onEnd,
  });
}

/**
 * Audible preview demonstrating alternating voice acting of both MCs (Khánh Vy & Ngọc Huy).
 */
export function playTestMCVoices(onEnd?: () => void): void {
  unlockOlympiaTTS();
  cancelTTS();
  const line1 = "Khánh Vy xin chào các bạn!";
  const line2 = "Ngọc Huy xin chào các bạn và chúc các bạn thi đấu thật tốt!";

  speakOlympiaTTS(line1, {
    role: "khanh_vy",
    segment: "intro_greeting",
    onEnd: () => {
      clearActivePauseTimer();
      activePauseTimer = setTimeout(() => {
        activePauseTimer = null;
        speakOlympiaTTS(line2, {
          role: "ngoc_huy",
          segment: "round_intro",
          onEnd,
        });
      }, 300);
    },
  });
}


// ============================================================================
// 10. Về Đích Deep Verdict/Explanation, Hope Star & Flexible Dialogue + VCNV Bell Delay
// ============================================================================

export function buildVeDichHopeStarPrompt(options: {
  ownerName: string;
  points: number;
  qIdx?: number;
  role?: DualMcRole;
}): { role: DualMcRole; text: string } {
  const cleanName = getContestantSpokenName(options.ownerName || "") || "bạn";
  const pts = Math.max(10, Math.round(options.points || 20));
  const role = options.role ?? "khanh_vy";
  return {
    role,
    text:
      options.qIdx === 0
        ? `Câu ${pts} điểm đầu tiên: bạn ${cleanName} có chọn Ngôi sao hy vọng không?`
        : `Câu ${pts} điểm: bạn ${cleanName} có chọn Ngôi sao hy vọng không?`,
  };
}

export function buildVeDichHopeStarActivatedCallout(options: {
  ownerName: string;
  points: number;
}): string {
  const cleanName = getContestantSpokenName(options.ownerName || "") || "bạn";
  const pts = Math.max(10, Math.round(options.points || 20));
  return `Bạn ${cleanName} đặt Ngôi sao hy vọng cho câu ${pts} điểm!`;
}

export function buildVeDichMcEncouragementSegment(options: {
  kind: "after_package" | "before_question" | "after_star";
  ownerName?: string;
  role?: DualMcRole;
  rngValue?: number;
}): DualMcScriptSegment {
  const role: DualMcRole = options.role ?? "khanh_vy";
  const cleanName = getContestantSpokenName(options.ownerName || "");
  const r = options.rngValue ?? Math.random();
  let text = "";
  if (options.kind === "after_star") {
    const starLines = [
      "Chúc bạn thành công và may mắn với lựa chọn này!",
      cleanName
        ? `Chúc bạn ${cleanName} thật tự tin, thành công và may mắn với lựa chọn Ngôi sao hy vọng này!`
        : "Chúc bạn thành công và may mắn với lựa chọn Ngôi sao hy vọng này!",
    ];
    text = starLines[Math.floor(r * starLines.length) % starLines.length];
  } else if (options.kind === "after_package") {
    const pkgLines = [
      "Chúc bạn thành công và may mắn với lựa chọn này!",
      cleanName
        ? `Chúc bạn ${cleanName} thành công với gói câu hỏi vừa lựa chọn!`
        : "Chúc bạn thành công với lựa chọn này!",
    ];
    text = pkgLines[Math.floor(r * pkgLines.length) % pkgLines.length];
  } else {
    const beforeQLines = [
      "Chúc bạn thành công với câu hỏi sau!",
      cleanName
        ? `Chúc bạn ${cleanName} thật bình tĩnh và thành công với câu hỏi sau!`
        : "Chúc bạn thành công và may mắn với câu hỏi sau!",
    ];
    text = beforeQLines[Math.floor(r * beforeQLines.length) % beforeQLines.length];
  }
  return {
    role,
    kind: "breather",
    pauseAfterMs: 0,
    text,
  };
}

export function buildVeDichNoHopeStarPreQuestion(options: {
  ownerName: string;
  points: number;
}): string {
  const cleanName = getContestantSpokenName(options.ownerName || "") || "bạn";
  const pts = Math.max(10, Math.round(options.points || 20));
  return `Không chọn Ngôi sao hy vọng. Câu ${pts} điểm cho bạn ${cleanName}:`;
}

export function buildVeDichMcFollowUpQuestion(options: {
  actorName: string;
  points: number;
  hopeStarActive?: boolean;
  isSteal?: boolean;
  qIdx?: number;
}): { role: "khanh_vy" | "ngoc_huy"; text: string } {
  const actor = getContestantSpokenName(options.actorName || "") || "bạn";
  const pts = Math.max(10, Math.round(options.points || 20));
  const turnIdx = Math.max(0, options.qIdx ?? 0);
  const role: "khanh_vy" | "ngoc_huy" = turnIdx % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  const prompts = options.isSteal
    ? [
        `Cơ hội ${pts} điểm cho bạn ${actor}. Bạn có chắc chắn với phương án vừa rồi không ạ?`,
        `Bạn ${actor} bấm chuông giành quyền rất nhanh! Vì sao bạn lại chọn đáp án này?`,
        `Một pha cướp điểm đầy bản lĩnh của bạn ${actor}. Dữ kiện nào giúp bạn chốt phương án vừa rồi?`,
        `Áp lực ${pts} điểm khi giành quyền trả lời là không nhỏ, bạn ${actor} có phân vân giữa đáp án nào khác không?`,
      ]
    : options.hopeStarActive
    ? [
        `Câu hỏi ${pts} điểm cùng Ngôi sao hy vọng của bạn ${actor}! Bạn có chắc chắn với phương án vừa rồi không ạ?`,
        `Với Ngôi sao hy vọng đang bật sáng, dữ kiện nào khiến bạn ${actor} tự tin lựa chọn đáp án này?`,
        `Một câu trả lời rất dứt khoát cho ngôi sao ${pts * 2} điểm! Vì sao bạn ${actor} quyết định chọn phương án này?`,
      ]
    : [
        `Bạn ${actor} đưa ra phương án cho câu ${pts} điểm. Bạn có chắc chắn với câu trả lời vừa rồi không ạ?`,
        `Lúc nãy bạn ${actor} có chút phân vân nào trước khi chốt đáp án này không?`,
        `Dữ kiện nào khiến bạn ${actor} tự tin lựa chọn phương án vừa rồi?`,
        `Vì sao bạn ${actor} lại nghĩ tới câu trả lời này cho câu hỏi ${pts} điểm?`,
      ];
  return {
    role,
    text: prompts[Math.floor(Math.random() * prompts.length)],
  };
}

export function buildVeDichPreVerdictReveal(options: {
  verdict: "correct" | "stealCorrect" | "stealWrong";
  ownerName: string;
  stealerName?: string;
  points: number;
  hopeStarActive?: boolean;
  answer?: string;
  explanation?: string;
  hint?: string;
  qIdx?: number;
  askedFollowUp?: boolean;
}): { role: "khanh_vy" | "ngoc_huy"; text: string } {
  const owner = getContestantSpokenName(options.ownerName || "") || "bạn";
  const stealer = options.stealerName ? getContestantSpokenName(options.stealerName) || "bạn" : undefined;
  const actor = stealer || owner;
  const pts = Math.max(10, Math.round(options.points || 20));
  const cleanAns = options.answer ? summarizeOlympiaAnswer(options.answer) : "";
  const expClean = (options.explanation || options.hint || "").trim().replace(/\.+$/, "");
  const turnIdx = Math.max(0, options.qIdx ?? 0);
  const role: "khanh_vy" | "ngoc_huy" = turnIdx % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  const answerLead = cleanAns ? `Đáp án chính xác là ${cleanAns}!` : "Câu trả lời hoàn toàn chính xác!";
  const expSentence = expClean ? ` ${expClean}.` : "";

  if (options.verdict === "correct") {
    const gained = options.hopeStarActive ? pts * 2 : pts;
    const starPart = options.hopeStarActive ? " với Ngôi sao hy vọng" : "";
    if (options.askedFollowUp) {
      return {
        role,
        text: `Và xin chúc mừng! ${answerLead}${expSentence} Bạn ${owner} ghi thêm ${gained} điểm${starPart}!`,
      };
    }
    return {
      role,
      text: expClean
        ? `Chúng ta cùng kiểm tra lại dữ kiện... ${expClean}. ${answerLead} Xin chúc mừng bạn ${owner} giành ${gained} điểm${starPart}!`
        : `Một câu hỏi ${pts} điểm đầy bản lĩnh của bạn ${owner}... ${answerLead} Xin chúc mừng bạn ghi thêm ${gained} điểm${starPart}!`,
    };
  }

  if (options.verdict === "stealCorrect") {
    if (options.askedFollowUp) {
      return {
        role,
        text: `Quá xuất sắc! ${answerLead}${expSentence} Xin chúc mừng bạn ${actor} giành được ${pts} điểm!`,
      };
    }
    return {
      role,
      text: expClean
        ? `Bạn ${actor} bấm chuông giành quyền rất nhanh... ${expClean}. ${answerLead} Chúc mừng bạn ghi thêm ${pts} điểm!`
        : `Pha bấm chuông cực kỳ quyết đoán của bạn ${actor}... ${answerLead} Chúc mừng bạn giành thêm ${pts} điểm!`,
    };
  }

  const lost = Math.floor(pts / 2);
  const ansClause = cleanAns ? `Đáp án đúng là ${cleanAns}.` : "Câu trả lời chưa chính xác.";
  const lead = options.askedFollowUp
    ? `Rất tiếc, câu trả lời vừa rồi chưa chính xác!`
    : `Rất hồi hộp chờ xem... Tiếc quá, phương án của bạn ${actor} chưa chính xác rồi!`;
  return {
    role,
    text: `${lead}${expSentence} ${ansClause} Bạn ${actor} bị trừ ${lost} điểm.`,
  };
}

export function buildVeDichDetailedVerdict(options: {
  verdict: "correct" | "wrong" | "stealCorrect" | "stealWrong" | "noSteal";
  ownerName: string;
  stealerName?: string;
  points: number;
  hopeStarActive?: boolean;
  answer?: string;
  explanation?: string;
  hint?: string;
  questionText?: string;
  ownerScoreAfter?: number;
  stealerScoreAfter?: number;
  hasMoreQuestions?: boolean;
  qIdx?: number;
  rng?: () => number;
}): { role: DualMcRole; text: string } {
  const rng = options.rng ?? Math.random;
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
  const role: DualMcRole = (options.qIdx ?? 0) % 2 === 0 ? "ngoc_huy" : "khanh_vy";
  const owner = getContestantSpokenName(options.ownerName || "") || "bạn";
  const stealer = options.stealerName ? getContestantSpokenName(options.stealerName) : "";
  const pts = Math.max(10, Math.round(options.points || 20));
  const cleanAns = options.answer
    ? formatFullOlympiaAnswer(options.answer) || options.answer.trim()
    : "";
  const rawExp = buildAnswerExplanation({
    answer: options.answer,
    explanation: options.explanation,
    hint: options.hint,
    questionText: options.questionText,
    round: "veDich",
    allowSafeFallback: false,
  });
  let expClean = rawExp ? rawExp.replace(/[.!?]+$/, "").trim() : "";
  // Prevent repeating the answer when an explanation already starts with "Đáp án đúng là X..."
  if (expClean && cleanAns) {
    const normAnsCmp = normalizeComparisonText(cleanAns);
    const clauses = expClean.split(/(?<=[.!?])\s+/);
    if (
      clauses.length > 0 &&
      /^(?:như vậy,?\s*)?đáp án(?:\s+(?:đúng|chính xác)(?:\s+của câu hỏi này)?)?(?:\s+là|:)/i.test(clauses[0]) &&
      normalizeComparisonText(clauses[0]).includes(normAnsCmp)
    ) {
      if (clauses.length > 1) {
        expClean = clauses.slice(1).join(" ").trim();
      } else {
        const strippedInline = expClean
          .replace(
            /^(?:như vậy,?\s*)?đáp án(?:\s+(?:đúng|chính xác)(?:\s+của câu hỏi này)?)?(?:\s+là|:)\s*[^,.;—–-]+[,.;—–-]*\s*/i,
            ""
          )
          .trim();
        expClean = strippedInline;
      }
    }
  }
  const expPart = expClean ? ` ${expClean}.` : "";

  if (options.verdict === "correct") {
    const gained = options.hopeStarActive ? pts * 2 : pts;
    const scorePart =
      typeof options.ownerScoreAfter === "number" ? `, đạt ${options.ownerScoreAfter} điểm` : "";
    const starPart = options.hopeStarActive ? " với Ngôi sao hy vọng" : "";
    const answerLead = cleanAns ? `Đáp án chính xác là ${cleanAns}!` : "Câu trả lời hoàn toàn chính xác!";
    const expSentence = expClean ? ` ${expClean}.` : "";
    const scoreOutro = `Bạn ${owner} ghi thêm ${gained} điểm${starPart}${scorePart}.`;

    const scenarios: string[] = [
      // 1. MC hỏi lại thí sinh / xác nhận sự tự tin rồi mới chốt đúng
      `Bạn ${owner} trả lời khá nhanh ở câu hỏi ${pts} điểm này... Không biết lúc nãy bạn có chút phân vân nào không nhỉ? ... Thật tuyệt vời! ${answerLead}${expSentence} ${scoreOutro}`,
      `Chà, bạn ${owner} đưa ra phương án rất dứt khoát! Bạn có chắc chắn với câu trả lời vừa rồi không ạ? ... Và xin chúc mừng! ${answerLead}${expSentence} ${scoreOutro}`,
      // 2. Câu giờ bằng giải thích / nhận định trước khi công bố đúng
      expClean
        ? `Chúng ta hãy cùng kiểm tra lại dữ kiện của câu hỏi này nhé... ${expClean}. Và như vậy, ${cleanAns || "câu trả lời vừa rồi"} hoàn toàn chính xác! ${scoreOutro}`
        : `Một câu hỏi ${pts} điểm đầy bản lĩnh dành cho bạn ${owner}... Hãy cùng chờ xem đáp án của chương trình là gì... Xin chúc mừng! ${answerLead} ${scoreOutro}`,
      // 3. Tạo cao trào giữ nhịp trường quay
      `Rất hồi hộp ở câu hỏi ${pts} điểm${starPart}... Bạn ${owner} đã giữ được sự bình tĩnh rất tốt! ${answerLead}${expSentence} ${scoreOutro}`,
    ];
    return {
      role,
      text: pick(scenarios).replace(/\s+/g, " ").trim(),
    };
  }

  if (options.verdict === "stealCorrect") {
    const scorePart =
      typeof options.stealerScoreAfter === "number" ? `, đạt ${options.stealerScoreAfter} điểm` : "";
    const answerLead = cleanAns ? `Đáp án chính xác là ${cleanAns}!` : "Câu trả lời hoàn toàn chính xác!";
    const expSentence = expClean ? ` ${expClean}.` : "";
    const actor = stealer || "bạn";
    const stealCorrectScenarios = [
      `Cơ hội ${pts} điểm dành cho bạn ${actor}... Không biết bạn có chắc chắn với lựa chọn vừa rồi không? ... Quá xuất sắc! ${answerLead}${expSentence} Chúc mừng bạn ${actor} giành ${pts} điểm${scorePart}.`,
      expClean
        ? `Bạn ${actor} rất nhanh tay nhấn chuông giành quyền trả lời... ${expClean}. Và ${answerLead} Chúc mừng bạn ${actor} ghi thêm ${pts} điểm${scorePart}.`
        : `Một pha bấm chuông cực kỳ quyết đoán của bạn ${actor}... Liệu có điểm số hay không? ... Xin chúc mừng! ${answerLead} Bạn ${actor} giành thêm ${pts} điểm${scorePart}.`,
    ];
    return {
      role,
      text: pick(stealCorrectScenarios).replace(/\s+/g, " ").trim(),
    };
  }

  if (options.verdict === "stealWrong") {
    const lost = Math.floor(pts / 2);
    const ansClause = cleanAns ? `Đáp án đúng là ${cleanAns}.` : "Câu trả lời chưa chính xác.";
    const actor = stealer || "bạn";
    const stealWrongScenarios = [
      `Cơ hội ${pts} điểm dành cho bạn ${actor}... Rất hồi hộp chờ xem... Ôi, rất tiếc, chưa chính xác rồi!${expPart} ${ansClause} Bạn ${actor} bị trừ ${lost} điểm.`,
      `Bạn ${actor} rất tự tin nhấn chuông giành quyền... Nhưng thật đáng tiếc!${expPart} ${ansClause} Bạn ${actor} bị trừ ${lost} điểm ở câu hỏi này.`,
    ];
    return {
      role,
      text: pick(stealWrongScenarios).replace(/\s+/g, " ").trim(),
    };
  }

  if (options.verdict === "noSteal") {
    const ansClause = cleanAns ? ` Đáp án đúng là: ${cleanAns}.` : "";
    const starPenalty = options.hopeStarActive ? ` Bạn ${owner} bị trừ ${pts} điểm.` : "";
    const noStealScenarios = [
      `5 giây giành quyền trả lời đã trôi qua nhưng chưa có tín hiệu chuông nào.${ansClause}${expPart}${starPenalty}`,
      `Hết 5 giây giành quyền trả lời, ba bạn còn lại đều chưa nhấn chuông.${ansClause}${expPart}${starPenalty}`,
    ];
    return {
      role,
      text: pick(noStealScenarios).replace(/\s+/g, " ").trim(),
    };
  }

  // Wrong before steal window: dramatic pause/commentary BEFORE inviting remaining contestants
  const starNote = options.hopeStarActive
    ? ` Bạn ${owner} bị trừ ${pts} điểm.`
    : "";
  const wrongScenarios = [
    `Bạn ${owner} vừa đưa ra câu trả lời cho câu hỏi ${pts} điểm... Có lẽ vẫn thiếu một chút may mắn rồi, rất tiếc đó chưa phải đáp án đúng!${starNote} Xin mời các bạn còn lại bấm chuông!`,
    `Một câu hỏi không hề đơn giản với bạn ${owner}... Rất tiếc câu trả lời chưa chính xác!${starNote} Cơ hội đang mở ra, xin mời các bạn còn lại giành quyền trả lời!`,
    `Hết thời gian suy nghĩ cho bạn ${owner}... Tiếc quá, chưa phải phương án của chương trình!${starNote} Xin mời ba bạn thí sinh còn lại nhanh tay bấm chuông!`,
    `Bạn ${owner} đã rất nỗ lực ở câu hỏi này, nhưng rất tiếc câu trả lời chưa đúng!${starNote} Mời các bạn còn lại bấm chuông!`,
  ];
  return {
    role,
    text: pick(wrongScenarios).replace(/\s+/g, " ").trim(),
  };
}

export function cancelVcnvBellInterrupt(): void {
  if (vcnvBellInterruptTimer) {
    clearTimeout(vcnvBellInterruptTimer);
    vcnvBellInterruptTimer = null;
  }
}

/**
 * Natural VCNV bell interruption:
 * - Waits ~450ms (nearest word/phrase boundary via `smoothStopOlympiaTTS`) instead of abruptly clipping TTS
 * - Speaks strictly once by the single MC handling the active VCNV turn
 */
export function handleVcnvBellInterrupt(
  contestantNames: string[],
  options?: SpeakTTSOptions & { interruptDelayMs?: number }
): void {
  cancelVcnvBellInterrupt();
  const stopDelayMs = smoothStopOlympiaTTS(45, options?.interruptDelayMs ?? 450);
  const delayMs = Math.max(380, stopDelayMs > 0 ? stopDelayMs + 50 : 420);
  const text = generateCnvBellsAnnouncement(contestantNames);
  if (!text) return;

  vcnvBellInterruptTimer = setTimeout(() => {
    vcnvBellInterruptTimer = null;
    const singleRole =
      options?.role && options.role !== "auto" && options.role !== "random"
        ? normalizeDualRole(options.role) ?? resolveTurnHosts("vcnv", options?.rowIdx ?? 0).readingHost
        : resolveTurnHosts("vcnv", options?.rowIdx ?? 0).readingHost;
    speakOlympiaTTS(text, {
      ...options,
      segment: "cnv_bell",
      role: singleRole,
    });
  }, delayMs);
}

let activeContestantVoiceCount = 0;
let activeContestantPlaybackPromise: Promise<boolean> | null = null;

export function isContestantSpeakingNow(): boolean {
  return activeContestantVoiceCount > 0 || activeContestantPlaybackPromise !== null;
}

function emitContestantBgmDuck(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("olympia:contestant-duck", { detail: { active } }));
  } catch {
    // ignore
  }
}

/**
 * Plays a Sandbox Bot contestant's spoken answer on the shared unlocked Web Audio AudioContext:
 * - Never blocked by iframe autoplay policy (reuses MC's unlocked AudioContext)
 * - Loud, clear GainNode boost (~1.85x) + ducks BGM to ~30% while speaking
 * - Natural intelligible rate (1.04-1.15x, never chipmunk-fast)
 * - Drives 3D contestant lip-sync (`__olympiaSpeakingSeat`) from start to `onended`
 * - Falls back cleanly to Web Speech if server TTS fetch fails
 * - Always resolves once the voice finishes speaking so MC waits before grading!
 */
let contestantPlaybackTail: Promise<unknown> = Promise.resolve();

export async function playContestantVoiceAsync(
  text: string,
  opts: {
    seatId?: number;
    gender?: "male" | "female";
    rapidFire?: boolean;
    isExplanation?: boolean;
    chorus?: boolean;
    voicePersona?: ContestantVoicePersonaId;
    mood?: BotMood;
    confidence?: number;
    loudShout?: boolean;
  } = {}
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const clean = String(text || "").trim();
  if (!clean) return false;

  const execute = async (): Promise<boolean> => {
    // Unless rapidFire or chorus, let any ongoing MC speech finish first so two voices never talk over each other
    if (!opts.rapidFire && !opts.chorus && activePlaybackPromise) {
      await Promise.race([
        activePlaybackPromise.catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 2600)),
      ]);
    }

    const seatIdNum = typeof opts.seatId === "number" ? opts.seatId : null;
    const seatIdx = seatIdNum ?? 0;
    const voiceSpec = resolveContestantVoiceSpec({
      seatId: seatIdx,
      gender: opts.gender,
      voicePersona: opts.voicePersona,
      mood: opts.mood,
      rapidFire: opts.rapidFire,
      isExplanation: opts.isExplanation,
      confidence: opts.confidence,
      loudShout: opts.loudShout,
    });
    const { role, rate, pitchStr, playbackRate, volumeBoost, webPitch, voiceProfile } = voiceSpec;

    activeContestantVoiceCount += 1;
    if (activeContestantVoiceCount === 1) {
      emitContestantBgmDuck(true);
    }
    if (seatIdNum !== null) {
      (window as any).__olympiaSpeakingSeat = seatIdNum;
    }

    try {
      const resolvedLang = detectTextLanguage(clean);
      const resp = await fetch("/api/olympia/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, role, lang: resolvedLang, rate, pitch: pitchStr, voiceProfile }),
      });

      if (resp.ok) {
        const arrayBuf = await resp.arrayBuffer();
        const ctx = getOrCreateAudioContext();
        if (ctx) {
          if (ctx.state === "suspended") {
            await ctx.resume().catch(() => {});
          }
          if (ctx.state === "running") {
            const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
            await new Promise<void>((resolve) => {
              const src = ctx.createBufferSource();
              const warmthFilter = ctx.createBiquadFilter();
              warmthFilter.type = "lowshelf";
              warmthFilter.frequency.value = 220;
              warmthFilter.gain.value = voiceProfile.warmthDb;

              const presenceFilter = ctx.createBiquadFilter();
              presenceFilter.type = "peaking";
              presenceFilter.frequency.value = 2400;
              presenceFilter.Q.value = 1.1;
              presenceFilter.gain.value = voiceProfile.presenceDb;

              const brightFilter = ctx.createBiquadFilter();
              brightFilter.type = "highshelf";
              brightFilter.frequency.value = 4200;
              brightFilter.gain.value = voiceProfile.brightnessDb;

              const gain = ctx.createGain();
              src.buffer = decoded;
              src.playbackRate.value = playbackRate;
              // Scale contestant loudness dynamically by confidence (loud shout ~2.2x, standard ~1.85x, hesitant ~1.55x)
              const vol = Math.min(2.6, Math.max(1.25, getOlympiaTtsVolume() * volumeBoost));
              gain.gain.setValueAtTime(opts.chorus ? vol * 0.72 : vol, ctx.currentTime);
              src.connect(warmthFilter);
              warmthFilter.connect(presenceFilter);
              presenceFilter.connect(brightFilter);
              brightFilter.connect(gain);
              gain.connect(getTtsOutputDestination(ctx));
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                try { src.disconnect(); } catch {}
                try { warmthFilter.disconnect(); } catch {}
                try { presenceFilter.disconnect(); } catch {}
                try { brightFilter.disconnect(); } catch {}
                try { gain.disconnect(); } catch {}
                resolve();
              };
              const safetyMs = Math.max(1800, Math.round(((decoded.duration || 1.5) / playbackRate) * 1000) + 600);
              const timer = setTimeout(finish, safetyMs);
              src.onended = () => {
                clearTimeout(timer);
                finish();
              };
              if (seatIdNum !== null) {
                (window as any).__olympiaSpeakingSeat = seatIdNum;
              }
              src.start(0);
            });
            return true;
          }
        }
      }

      // Fallback to Web Speech API with per-persona pitch/rate/voice separation so contestant voice never drops
      if (typeof window.speechSynthesis !== "undefined") {
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(clean);
          u.lang = "vi-VN";
          const voices = window.speechSynthesis.getVoices?.() ?? [];
          const viVoices = voices.filter((v) => /vi/i.test(v.lang));
          if (viVoices.length > 0) {
            u.voice = viVoices[seatIdx % viVoices.length];
          }
          u.rate = rate;
          u.pitch = webPitch;
          u.volume = opts.loudShout ? 1.0 : 0.92;
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          const timer = setTimeout(finish, 4200);
          u.onend = () => { clearTimeout(timer); finish(); };
          u.onerror = () => { clearTimeout(timer); finish(); };
          window.speechSynthesis.speak(u);
        });
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      if (seatIdNum !== null && (window as any).__olympiaSpeakingSeat === seatIdNum) {
        (window as any).__olympiaSpeakingSeat = null;
      }
      activeContestantVoiceCount = Math.max(0, activeContestantVoiceCount - 1);
      if (activeContestantVoiceCount === 0) {
        emitContestantBgmDuck(false);
      }
    }
  };

  if (opts.chorus) {
    return execute();
  }
  const queued = contestantPlaybackTail.then(execute, execute);
  contestantPlaybackTail = queued.catch(() => false);
  activeContestantPlaybackPromise = queued;
  void queued.finally(() => {
    if (activeContestantPlaybackPromise === queued) {
      activeContestantPlaybackPromise = null;
    }
  });
  return queued;
}

export interface ContextualMcBanter {
  role: "khanh_vy" | "ngoc_huy";
  askText: string;
  contestantReply: string;
  allSayNo: boolean;
  punchline: string;
}

/**
 * Generates occasional light, witty VTV3-style MC banter on relatable everyday hooks
 * in a question (e.g. marbles/"bi", chess, swimming, football, coffee), with contestants
 * reacting and the MC delivering a playful punchline.
 */
export function buildContextualMcBanter(opts: {
  questionText?: string | null;
  correctCount: number;
  aiBanterHook?: { ask: string; topicNoun: string } | null;
  rng?: () => number;
}): ContextualMcBanter | null {
  const q = String(opts.questionText ?? "").trim();
  if (!q) return null;
  const rng = opts.rng ?? Math.random;
  const qLower = q.toLowerCase();

  let matched: { ask: string; noun: string } | null = null;
  if (opts.aiBanterHook?.ask && opts.aiBanterHook?.topicNoun) {
    matched = { ask: opts.aiBanterHook.ask, noun: opts.aiBanterHook.topicNoun };
  } else {
    const hooks: Array<{
      pattern: RegExp;
      ask: string;
      noun: string;
    }> = [
      {
        pattern: /\b(viên bi|bắn bi|số bi|hộp bi)\b/i,
        ask: "Cho hỏi thật cả 4 bạn thí sinh, ở đây có ai biết chơi bắn bi không ạ?",
        noun: "chơi bi",
      },
      {
        pattern: /\b(cờ vua|bàn cờ|quân cờ|cờ tướng)\b/i,
        ask: "Không biết trong 4 bạn nhà leo núi hôm nay, có ai hay chơi cờ không nhỉ?",
        noun: "chơi cờ",
      },
      {
        pattern: /\b(bóng đá|sân bóng|cầu thủ|quả bóng)\b/i,
        ask: "Hỏi nhỏ các bạn một chút, ở đây có ai là fan cứng của môn bóng đá không ạ?",
        noun: "bóng đá",
      },
      {
        pattern: /\b(bơi lội|hồ bơi|bể bơi)\b/i,
        ask: "Cho anh hỏi vui một chút, cả 4 bạn ở đây đều biết bơi hết chứ ạ?",
        noun: "bơi lội",
      },
      {
        pattern: /\b(xe đạp|đạp xe)\b/i,
        ask: "Hỏi thật các bạn thí sinh, ở đây có bạn nào vẫn hay đạp xe đi học không ạ?",
        noun: "đạp xe",
      },
      {
        pattern: /\b(nấu ăn|món ăn|nhà bếp|nấu nướng)\b/i,
        ask: "Không biết ngoài giờ ôn thi Olympia thì có bạn nào khéo tay hay vào bếp nấu ăn không ạ?",
        noun: "nấu ăn",
      },
      {
        pattern: /\b(cà phê|ly cà phê)\b/i,
        ask: "Hỏi vui một chút nhé, trong 4 bạn có ai hay thức khuya ôn bài cùng cà phê không ạ?",
        noun: "cà phê",
      },
      {
        pattern: /\b(trà sữa|uống trà|quán trà)\b/i,
        ask: "Cho hỏi thật các bạn thí sinh là ở đây có ai thuộc hội nghiện trà sữa không ạ?",
        noun: "trà sữa",
      },
      {
        pattern: /\b(đọc sách|cuốn sách|tiểu thuyết|truyện tranh)\b/i,
        ask: "Hỏi nhẹ một câu, ngoài sách giáo khoa ra thì các bạn có hay đọc thêm sách truyện không nhỉ?",
        noun: "đọc sách",
      },
      {
        pattern: /\b(âm nhạc|bài hát|ca sĩ|nhạc cụ|piano|guitar)\b/i,
        ask: "Không biết trong các bạn thí sinh hôm nay có ai biết chơi nhạc cụ hay thích hát hò không ạ?",
        noun: "âm nhạc",
      },
      {
        pattern: /\b(điện ảnh|bộ phim|rạp chiếu phim)\b/i,
        ask: "Hỏi thật nhé, thời gian ôn thi căng thẳng vừa rồi các bạn có kịp đi xem phim giải trí không?",
        noun: "xem phim",
      },
      {
        pattern: /\b(trò chơi điện tử|chơi game|esports)\b/i,
        ask: "Nói nhỏ với MC thôi nhé, ở đây có bạn nào thỉnh thoảng cũng chơi game giải tỏa áp lực không?",
        noun: "chơi game",
      },
      {
        pattern: /\b(du lịch|chuyến đi|máy bay|tàu hỏa)\b/i,
        ask: "Nếu được chọn đi du lịch ngay sau cuộc thi này, không biết có bạn nào muốn xách balo lên luôn không ạ?",
        noun: "du lịch",
      },
      {
        pattern: /\b(mạng xã hội|facebook|tiktok|internet)\b/i,
        ask: "Cho hỏi thật, tối qua trước ngày ghi hình có bạn nào còn lướt mạng xã hội khuya không ạ?",
        noun: "lướt mạng",
      },
      {
        pattern: /\b(chụp ảnh|máy ảnh|bức ảnh)\b/i,
        ask: "Không biết ở đây có bạn nào có sở thích chụp ảnh lưu giữ kỷ niệm không nhỉ?",
        noun: "chụp ảnh",
      },
      {
        pattern: /\b(thú cưng|con mèo|con chó|nuôi chó|nuôi mèo)\b/i,
        ask: "Hỏi vui các bạn một chút, ở nhà có bạn nào đang nuôi một bé thú cưng làm bạn học bài cùng không ạ?",
        noun: "thú cưng",
      },
      {
        pattern: /\b(cơn mưa|mùa mưa|dự báo thời tiết)\b/i,
        ask: "Nhắc tới chuyện thời tiết, không biết các bạn thích trời nắng ráo hay những ngày mưa mát mẻ hơn ạ?",
        noun: "thời tiết",
      },
      {
        pattern: /\b(đồng hồ|thức dậy|ngủ nướng|giấc ngủ)\b/i,
        ask: "Hỏi thật nhé, sáng nay có bạn nào phải đặt tới 3 cái báo thức mới dậy kịp đến trường quay không?",
        noun: "dậy sớm",
      },
    ];
    const hit = hooks.find((h) => h.pattern.test(qLower));
    if (hit) matched = { ask: hit.ask, noun: hit.noun };
  }
  if (!matched) return null;

  const allSayNo = opts.correctCount === 0 ? rng() < 0.72 : rng() < 0.35;
  const role: "khanh_vy" | "ngoc_huy" = rng() < 0.5 ? "ngoc_huy" : "khanh_vy";

  if (allSayNo) {
    const punchline =
      opts.correctCount === 0
        ? `À, hóa ra là các bạn đều không biết ${matched.noun} cả... và rất tiếc là ở câu hỏi về ${matched.noun} này thì cả 4 bạn cũng đều tính chưa chính xác rồi ạ!`
        : `Ồ, các bạn đồng lòng lắc đầu không biết ${matched.noun} luôn, nhưng rất bất ngờ là vẫn có ${opts.correctCount} bạn giải chuẩn câu hỏi này đấy ạ!`;
    return {
      role,
      askText: matched.ask,
      contestantReply: "Dạ không ạ!",
      allSayNo: true,
      punchline,
    };
  }

  const punchline =
    opts.correctCount === 0
      ? `Có bạn giơ tay biết ${matched.noun} đấy, nhưng mà riêng câu hỏi này thì cả 4 bạn lại tính nhầm hết rồi!`
      : `Vừa biết ${matched.noun} lại vừa có ${opts.correctCount} bạn trả lời chính xác luôn, rất tuyệt vời!`;
  return {
    role,
    askText: matched.ask,
    contestantReply: rng() < 0.5 ? "Dạ có em ạ!" : "Dạ em có biết một chút ạ!",
    allSayNo: false,
    punchline,
  };
}
