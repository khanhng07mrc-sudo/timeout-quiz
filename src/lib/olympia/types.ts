// Olympia game mode — shared types (server engine + clients)

export type RoundId = "khoiDong" | "vcnv" | "tangToc" | "veDich" | "cauHoiPhu";

/** Canonical play order. Câu hỏi phụ is always last and system-managed. */
export const ROUND_ORDER: RoundId[] = ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"];

export const ROUND_LABELS: Record<RoundId, string> = {
  khoiDong: "Khởi Động",
  vcnv: "Vượt Chướng Ngại Vật",
  tangToc: "Tăng Tốc",
  veDich: "Về Đích",
  cauHoiPhu: "Câu Hỏi Phụ",
};

export type RulesetId =
  | "O13"
  | "O14"
  | "O15"
  | "O16"
  | "O17"
  | "O18"
  | "O19"
  | "O20"
  | "O21"
  | "O22"
  | "O23"
  | "O24"
  | "O25"
  | "O26"
  | "O27";

export type AudioSeason = "O13-21" | "O22" | "O23" | "O24-25" | "O26";
export type AudioChannel = "both" | "left" | "right";
export type O22Quarter = 1 | 2 | 3;
export type ChpQuestionLimit = 3 | "unlimited";

export const MAX_SEATS = 8;

export const KHOI_DONG_SUBJECTS = [
  "Toán",
  "Lý",
  "Hóa",
  "Sinh",
  "Văn",
  "Sử",
  "Địa",
  "Thể thao",
  "Nghệ thuật",
  "Lĩnh vực khác",
  "Tiếng Anh",
] as const;

export type KhoiDongSubject = (typeof KHOI_DONG_SUBJECTS)[number];

/** 6 phân vùng chuẩn ở vòng Khởi Động */
export type KdZoneId =
  | "MATH_IT"
  | "NATURAL_SCI"
  | "SOCIAL_SCI"
  | "ARTS_SPORTS"
  | "FOREIGN_LANG"
  | "GENERAL";

export const KD_ZONES: KdZoneId[] = [
  "MATH_IT",
  "NATURAL_SCI",
  "SOCIAL_SCI",
  "ARTS_SPORTS",
  "FOREIGN_LANG",
  "GENERAL",
];

export const KD_ZONE_LABELS: Record<KdZoneId, string> = {
  MATH_IT: "Toán - Tin",
  NATURAL_SCI: "Khoa học tự nhiên (Lý, Hóa, Sinh)",
  SOCIAL_SCI: "Khoa học xã hội (Văn, Sử, Địa)",
  ARTS_SPORTS: "Nghệ thuật - Thể thao",
  FOREIGN_LANG: "Tiếng Anh - Ngoại ngữ",
  GENERAL: "Hiểu biết chung",
};

export const KD_ZONE_SHORT_LABELS: Record<KdZoneId, string> = {
  MATH_IT: "Toán - Tin",
  NATURAL_SCI: "KHTN (Lý-Hóa-Sinh)",
  SOCIAL_SCI: "KHXH (Văn-Sử-Địa)",
  ARTS_SPORTS: "Nghệ thuật - Thể thao",
  FOREIGN_LANG: "Tiếng Anh",
  GENERAL: "Hiểu biết chung",
};

/** 3 phân vùng lớn ở vòng Về Đích */
export type VdZoneId = "KHTN" | "KHXH" | "HBC";

export const VD_ZONES: VdZoneId[] = ["KHTN", "KHXH", "HBC"];

export const VD_ZONE_LABELS: Record<VdZoneId, string> = {
  KHTN: "Khoa học tự nhiên (Toán, Lý, Hóa, Sinh)",
  KHXH: "Khoa học xã hội (Văn, Sử, Địa)",
  HBC: "Hiểu biết chung (Thể thao, Nghệ thuật, Tiếng Anh, Đời sống)",
};

export const VD_ZONE_SHORT_LABELS: Record<VdZoneId, string> = {
  KHTN: "Khoa học tự nhiên",
  KHXH: "Khoa học xã hội",
  HBC: "Hiểu biết chung",
};

// ── Question set (same shape as the original app's questions/*.json) ──
export interface QA {
  q: string;
  a: string;
  /** optional list of alternate accepted answers/synonyms */
  acceptedAnswers?: string[];
  /** optional subject/category label (e.g. Toán, Lý, Hóa, Sinh, Văn, Sử, Địa, Thể thao, Nghệ thuật, Lĩnh vực khác, Tiếng Anh) */
  subject?: string;
  /** optional explanation for answer */
  explanation?: string;
  /** optional hint/note */
  hint?: string;
  /** 1 of 6 Khởi Động zones */
  kdZone?: KdZoneId;
  /** 1 of 3 Về Đích macro-zones */
  vdZone?: VdZoneId;
  /** AI classification confidence (0..100) */
  aiConfidence?: number;
  /** Whether this question has already been used in a match */
  used?: boolean;
  usedAt?: string;
  /** optional media attached to the question (image/video/audio url) */
  media?: string;
  mediaType?: "image" | "video" | "audio";
  /** Expected spoken/written answer language ("en" for English Về Đích video questions) */
  answerLanguage?: "vi" | "en";
  /** Broadcast video format: 2-person Q&A dialogue vs foreign speaker / narrator with subtle clues */
  videoStyle?: "dialogue" | "narrator";
  /** 100% blind spoken script heard in the video (NEVER includes the official answer) */
  videoTranscript?: string;
  /** Approximate video duration in seconds (used by Auto-Host safety timer) */
  videoDurationSec?: number;
}

export interface VeDichQuestion extends QA {
  type?: "theory" | "practice";
}

export interface TangTocClueImage {
  url: string;
  /** Second offset from question start when this clue image appears (e.g. 0, 5, 10, 15) */
  atSecond?: number;
  atSec?: number;
  label?: string;
}

export interface TangTocQuestion {
  media?: string;
  /** Optional 30s animated video asset (O13-O21 and O26+) */
  media30s?: string;
  /** Optional 40s animated video asset (O22-O25) */
  media40s?: string;
  /** True when the video ends with a ~4.5s answer-reveal segment after clueEndSec */
  hasVideoAnswerTail?: boolean;
  /** Clue duration limit in seconds before the answer tail begins (e.g. 30 or 40) */
  videoClueEndSec?: number;
  /** Optional ID linking into the built-in Tang Toc Video Pool */
  videoPoolId?: string;
  type?: "image" | "video" | "audio";
  /** optional text prompt shown with the media */
  q?: string;
  answer: string;
  acceptedAnswers?: string[];
  /** optional explanation for answer */
  explanation?: string;
  duration?: number;
  /** question category (O13+: iq = Câu 1 IQ, data = Câu 2 & 4 Dữ kiện, arrange = Câu 3 Sắp xếp/lọc ảnh) */
  category?: "iq" | "data" | "arrange";
  /** progressive (reveals 1 clue step at a time by atSecond) vs grid (all A-F tiles shown simultaneously) */
  clueMode?: "progressive" | "grid";
  /** optional timed sequence of clue images for "data" (Dữ kiện mở dần) or "arrange" questions */
  clueImages?: TangTocClueImage[];
  /** optional answer/solution image replacing the question image */
  answerImage?: string;
  /** Whether this question has already been used */
  used?: boolean;
}

export interface VcnvRowDef {
  hint: string;
  answer: string;
  /** optional explanation for row answer */
  explanation?: string;
  /** Character count of the primary keyword */
  letterCount?: number;
  /** optional list of alternate accepted answers/synonyms (must match character length) */
  acceptedAnswers?: string[];
  media?: string;
  mediaType?: "image" | "video" | "audio";
  used?: boolean;
}

export interface VcnvSetDef {
  id?: string;
  title?: string;
  mysteryImage?: string;
  /** Optional 5 accurate visual descriptions matching pieces 1..5 (TL, TR, BR, BL, Center) */
  pieceDescriptions?: string[];
  answer: string;
  rows: VcnvRowDef[];
  centerQuestion?: QA;
  used?: boolean;
}

export interface OlympiaQuestionSet {
  id?: string;
  name: string;
  description?: string;
  targetRuleset?: RulesetId;
  /** Whether to draw questions using Stratified Fair Draw across subject zones (default true) */
  balancedRandom?: boolean;
  updatedAt?: string;
  khoiDong: {
    solo: Record<string, QA[]>; // "1".."8"
    shared: QA[];
  };
  vcnv: VcnvSetDef;
  /** Optional pool of multiple VCNV sets (e.g. 4 consecutive matches: 3 Weekly + 1 Monthly). Engine automatically selects the first unused set. */
  vcnvSets?: VcnvSetDef[];
  vcnvBackup?: VcnvSetDef;
  tangToc: TangTocQuestion[];
  /** Optional era-specific Tăng Tốc pack adhering to O13-O21 rules (30s×4, including 2×30s videos per match) */
  tangTocO13?: TangTocQuestion[];
  /** Optional era-specific Tăng Tốc pack adhering to O22-O25 rules (10/20/30/40s, including 30s Q3 + dedicated 40s Q4 video) */
  tangTocO22?: TangTocQuestion[];
  tangTocBackup?: TangTocQuestion[];
  veDich: Record<string, VeDichQuestion[]>; // "10" | "20" | "30" | "40"
  cauHoiPhu: QA[];
}

export type QuestionSet = OlympiaQuestionSet;

// ── Ruleset ──
export type KdSegmentKind = "solo" | "shared" | "turn";

export interface KdSegmentDef {
  kind: KdSegmentKind;
  label: string;
  /** solo: seat index that answers */
  seat?: number;
  questions: number;
  /** per-question timer (ms). For globalMs segments this is the short answer window. */
  perQuestionMs: number;
  /** if set, whole segment is bounded by one global clock instead of a question count */
  globalMs?: number;
}

export interface OlympiaRuleset {
  id: RulesetId;
  label: string;
  /** folder under /olympia-audio/ */
  audioSeason: AudioSeason;
  note?: string;
  khoiDong: {
    correctPoints: number;
    /** penalty when a buzzing seat answers wrong in shared / turn segments */
    wrongPenalty: number;
    /** wrong answer locks that seat out of the next question instead (O22 early stages) */
    lockoutOnWrong: boolean;
    segments: (seatCount: number) => KdSegmentDef[];
  };
  vcnv: {
    rowPoints: number;
    /**
     * Points for solving the keyword:
     * - If 6 elements: index 0..4 = openedRows (0..4), index 5 = after center question (question #5) opened.
     * - If 5 elements: legacy format where 0 or 1 opened rows = index 0, 2..4 = index 1..3, after all 4/center = index 4.
     */
    cnvPoints: number[];
    rowTimerMs: number;
  };
  tangToc: {
    timers: number[]; // ms per question
    // tier points depend on the number of contestants X — see tangTocTierPoints()
  };
  veDich: {
    questionsPerSeat: number;
    selectionMode?: "presetPackages" | "customPoints";
    /** Fixed package definitions for O13–O19: e.g. { "40": [10,10,10,10], "60": [10,10,20,20], "80": [10,20,20,30] } */
    presetPackages?: Record<string, number[]>;
    pointOptions: number[];
    thinkMs: Record<string, number>; // by points
    stealMs: number;
    stealPenaltyDivisor: number;
    /** "seat_order" (O13–O20: 1 -> X) or "highest_unplayed" (O21–O26: highest current score among unplayed seats) */
    turnOrderMode?: "seat_order" | "highest_unplayed";
  };
  cauHoiPhu: { timerMs: number };
}

// ── Runtime state ──
export interface TimerState {
  totalMs: number;
  remainingMs: number;
  /** server epoch ms when running began; null if paused */
  startedAt: number | null;
  /** server epoch ms when timer expired (used for last-ms answer submission grace) */
  finishedAt?: number | null;
}

export interface Seat {
  id: number; // 0..7
  name: string;
  school?: string; // Tên trường THPT / Tên đội
  gender?: "male" | "female"; // Giới tính thí sinh (mặc định xen kẽ theo ghế nếu bỏ trống)
  playerKey: string | null; // reconnect token owner
  connected: boolean;
  score: number;
  approved?: boolean; // Đã được Host phê duyệt chính thức
}

export interface JoinRequest {
  id: string; // playerKey / token
  name: string;
  school?: string;
  seatId: number;
  requestedAt: number;
}

export type ContestantGestureType =
  | "wave_single"
  | "fist_pump"
  | "hand_on_heart_bow"
  | "wave_double"
  | "heart_pose";

export interface ContestantEntranceState {
  active: boolean;
  startedAt: number;
  currentSeatIdx: number;       // Thí sinh đang thực hiện đi xuống (0..N-1)
  seatStartedAt: number;        // Timestamp bắt đầu lượt của thí sinh hiện tại
  seatGestures: ContestantGestureType[]; // Mảng động tác ngẫu nhiên được bốc cho từng thí sinh
  seatStartTimes?: number[];    // Mảng timestamp bắt đầu của từng thí sinh (hỗ trợ chuyển động gối đầu đan xen)
}

export interface Cue {
  id: number;
  /** relative sound id, e.g. "khoidong/correct" — client resolves with season */
  sound: string;
  kind: "sound" | "bgm" | "stop" | "pause_bgm" | "resume_bgm";
  pan?: "both" | "left" | "right";
  bgmSound?: string;
  isManual?: boolean;
  /** Optional playback speed/pitch rate (e.g., 0.98..0.92 for summary_rank_4 on ranks 5..8) */
  playbackRate?: number;
}

export type AudioCue = Cue;

export interface OlympiaConfig {
  rulesetId: RulesetId;
  /** Optional room / competition display name */
  name?: string;
  /** Initial server-side TTS enabled flag (defaults to true) */
  ttsEnabled?: boolean;
  /** user-selected rounds (without cauHoiPhu) */
  rounds: RoundId[];
  questionSet: OlympiaQuestionSet;
  /** When true (default), draw questions randomly while balancing across 6 KD zones & 3 VD zones */
  balancedRandom?: boolean;
  /** Number of contestants / seats (2..8). Defaults to 8 if not specified. */
  seatCount?: number;
  /** Pre-configured teams / contestants (for Sandbox or preset matches) */
  teams?: Array<{ name: string; color?: string; gender?: "male" | "female" }>;
  /** Initial 3D avatar genders per seat index (used when creating standard rooms) */
  seatGenders?: Array<"male" | "female">;
  /** Olympia 22 Quarter selection (1 = Quý 1, 2 = Quý 2, 3 = Quý 3 - CKN) */
  o22Quarter?: O22Quarter;
  /** Maximum questions in Câu hỏi phụ (3 or "unlimited"), independent of season (unlimited native from O27+) */
  chpQuestionLimit?: ChpQuestionLimit;
  /** When true (default), play show_intro opening sound on room creation */
  playIntroOnCreate?: boolean;
  /** When true, create a standalone Tiebreaker room playing only Câu hỏi phụ (Play-off điểm nhì) */
  standaloneChp?: boolean;
  /** Custom contestants for standalone Tiebreaker room (names & starting scores) */
  chpContestants?: Array<{ name: string; score: number; gender?: "male" | "female" }>;
  /** Custom initial scores for seats */
  seatInitialScores?: number[];
  /** Summary mode: "graphic" (2D scoreboard) | "cinematic_o27" (3D close-ups from lowest to highest score, default) */
  summaryMode?: "graphic" | "cinematic_o27";
}

export type RoundStatus = "pending" | "active" | "done";

export interface KhoiDongState {
  started?: boolean;
  startCooldownUntil?: number;
  segments: KdSegmentDef[];
  segIdx: number;
  qIdx: number; // -1 = not opened yet
  phase: "intro" | "idle" | "question" | "result" | "segmentDone";
  timer: TimerState; // per-question
  globalTimer: TimerState | null;
  buzzedSeat: number | null;
  buzzOpen: boolean;
  buzzUnlockAt?: number;
  buzzHoldUntil?: number;
  lockedSeats: number[]; // locked out for next question (O22 lockout) or this question after wrong
  nextLockedSeats: number[];
  poolCursor: number;
  /** Pre-balanced per-seat question queues when balancedRandom is enabled */
  seatQueues?: Record<number, QA[]>;
  /** Pre-balanced shared question queue when balancedRandom is enabled */
  sharedQueue?: QA[];
  current: {
    q: string;
    a: string;
    subject?: string;
    explanation?: string;
    hint?: string;
    kdZone?: KdZoneId;
    vdZone?: VdZoneId;
    media?: string;
    mediaType?: string;
  } | null;
  lastVerdict: "correct" | "wrong" | null;
  /** Whether the question content has been revealed to viewers/players (false during ready/open_question prelude until first "Câu tiếp" click) */
  questionRevealed?: boolean;
  questionRevealedAt?: number;
  noBuzzWrongUnlockAt?: number;
  bgmMode?: "auto" | "manual";
  currentBgmTrack?: "kd_bgm_1" | "kd_bgm_2" | "kd_bgm_3";
  /** True if bgm 3 has already been chosen/activated during the current turn (restricts switching back to 1 or 2) */
  bgm3UsedInTurn?: boolean;
  /** Whether question subject/category should be displayed on broadcast graphics (defaults to false) */
  showSubject?: boolean;
}

export interface AnswerAttempt {
  text?: string;
  answer?: string;
  /** Elapsed milliseconds from question timer start */
  ms: number;
  /** Server timestamp */
  at?: number;
}

export interface VcnvAnswerRecord {
  text: string;
  at: number;
  ms?: number;
  /** Penultimate (2nd-to-last) answer text if player submitted >= 2 times */
  previousText?: string;
  previousMs?: number;
  /** Full chronological list of all submitted answers in this question (for Detailed Transcript) */
  history?: AnswerAttempt[];
}

export interface TangTocSubmissionRecord {
  answer: string;
  ms: number;
  /** Penultimate (2nd-to-last) answer text if player submitted >= 2 times */
  previousAnswer?: string;
  previousMs?: number;
  /** Full chronological list of all submitted answers in this question (for Detailed Transcript) */
  history?: AnswerAttempt[];
}

export interface VcnvRowState extends VcnvRowDef {
  opened: boolean;
  wrong: boolean;
}

export interface VcnvState {
  rows: VcnvRowState[];
  keyword: string;
  mysteryImage?: string;
  pieceDescriptions?: string[];
  centerQuestion?: QA;
  centerOpened?: boolean;
  centerWrong?: boolean;
  /** Tracks whether each horizontal row (0..3) has actually had its question revealed */
  questionRevealedRows?: boolean[];
  /** Tracks whether the center question (row 4) has actually had its question revealed */
  centerQuestionRevealed?: boolean;
  currentRow: number; // -1 none, 0..3 row, 4 = center question (#5)
  phase: "grid" | "selecting" | "question" | "waitingAnswer" | "answers" | "done";
  timer: TimerState;
  answers: Record<number, VcnvAnswerRecord>;
  answersRevealed: boolean;
  /** seats that rang the keyword bell, in order */
  bells: { seat: number; before: boolean; atMs?: number; judgedWrong?: boolean }[];
  eliminatedSeats: number[];
  openedCount: number;
  piecesRevealed: boolean[];
  solvedBy: number | null;
  rowResults: Record<number, number[]>; // rowIdx (0..4) -> seats awarded
  revealedCorrectAnswer?: boolean;
  keywordLength?: number;
  lastJudgedWrongAt?: number;
  revealCount?: number;
  /** True only after Host clicks "Mở Các Hàng Ngang" (Studio-first opening shows 3D studio first) */
  gridRevealed?: boolean;
  /** Incrementing counter for each grid reveal ("Mở Các Hàng Ngang") */
  gridRevealCount?: number;
  /** Seat currently designated to choose the next horizontal row */
  selectorSeat?: number | null;
  /** 1-based ordinal counter of horizontal row selections made/active in this round */
  selectorTurnCount?: number;
  /** Incrementing event counter emitted each time a horizontal row/center question is graded */
  rowGradeSeq?: number;
  /** Metadata of last graded VCNV row or center question for exact grouped-score TTS */
  lastRowGrade?: {
    row: number;
    seq: number;
    correct: boolean;
    awardedSeats: number[];
    pointsEach: number;
  };
}

export interface TangTocRankingItem {
  seat: number;
  answer: string;
  ms: number;
  noAnswer: boolean;
  wrong?: boolean;
  points?: number;
  previousAnswer?: string;
  previousMs?: number;
  history?: AnswerAttempt[];
}

export interface TangTocState {
  qIdx: number; // -1 none
  phase: "idle" | "question" | "ranking" | "graded" | "waitingAnswer";
  timer: TimerState;
  submissions: Record<number, TangTocSubmissionRecord>;
  ranking: TangTocRankingItem[];
  questions: TangTocQuestion[];
  backupQuestions?: TangTocQuestion[];
  isBackupQuestion?: boolean;
  correctAnswer?: string;
  revealedCorrectAnswer?: boolean;
  viewMode?: "question" | "ranking";
  showAnswerImage?: boolean;
  showWaitingBg?: boolean;
  hideOverlay?: boolean;
  revealCount?: number;
}

export interface VeDichState {
  order: number[]; // seat order
  turnIdx: number;
  playedSeats?: number[];
  phase: "idle" | "choosing" | "packageReady" | "thinking" | "stealing" | "result" | "seatDone";
  packageReadyAt?: number;
  onStage?: boolean;
  onStageAt?: number | null;
  packages: Record<number, { points: number; q: VeDichQuestion }[]>;
  qIdx: number;
  current: { points: number; q: VeDichQuestion } | null;
  timer: TimerState;
  practiceTimerActive?: boolean;
  /** Video playback modal state for Về Đích video questions (English / Practical) */
  videoModal?: {
    open: boolean;
    playing: boolean;
    playedOnce: boolean;
    autoClose: boolean;
    startedAt: number | null;
  };
  steal: { timer: TimerState; open: boolean; buzzedSeat: number | null; buzzHoldUntil?: number } | null;
  hopeStarUsed: number[];
  hopeStarActive: boolean;
  hopeStarPendingQIdx?: number | null;
  deductedOnSteal: boolean;
  pointers: Record<string, number>;
  /** Keys of VeDich questions already drawn in this match */
  usedKeys?: string[];
  lastVerdict: "correct" | "wrong" | "stealCorrect" | "stealWrong" | "noSteal" | null;
  /** TTS-only correct answer populated strictly on phase === "result" so MC can announce it without displaying on LED */
  ttsAnswer?: string;
  lastGradeUndo?: {
    seatId: number;
    scoreDelta: number;
    prevHopeStar: boolean;
    prevDeductedOnSteal: boolean;
    prevVerdict: "correct" | "wrong" | "stealCorrect" | "stealWrong" | "noSteal" | null;
    transcriptLenBefore: number;
  } | null;
  /** Delayed score commits applied ~1.0s after verdict camera cut so viewers visibly see +/- points */
  pendingScoreCommits?: Array<{ seatId: number; delta: number; commitAt: number }>;
}

export interface ChpDrawCard {
  id: number;
  pickedBySeat: number | null;
  orderIndex?: number;
  outcome: "winner" | "thanks" | "hidden";
  revealed: boolean;
}

export interface ChpDrawLotsState {
  phase: "waitingBell" | "picking" | "revealed";
  bellOpen: boolean;
  bellStartedAt?: number;
  /** Tied contestants sorted strictly in buzzer-press order (1st buzzer picks 1st) */
  buzzOrder: number[];
  /** Index inside buzzOrder currently picking a card */
  currentPickerIdx: number;
  pickedStartedAt?: number;
  cards: ChpDrawCard[];
  winnerSeat: number | null;
  startedAt: number;
  revealedAt?: number;
}

export interface CauHoiPhuState {
  tied: number[];
  seatsConfirmed?: boolean;
  seatsConfirmedAt?: number;
  qIdx: number; // -1 none
  phase: "idle" | "question" | "result" | "drawLots" | "done";
  timer: TimerState;
  buzzOpen: boolean;
  buzzedSeat: number | null;
  buzzedAt?: number;
  buzzHoldUntil?: number;
  buzzedThisQuestion: number[];
  winner: number | null;
  drawLots?: ChpDrawLotsState | null;
  questions: QA[];
}

export interface TranscriptBuzzerItem {
  order: number;
  seat: number;
  name: string;
  ms?: number;
  beforeReveal?: boolean;
  note?: string;
  verdict?: "correct" | "wrong";
}

export interface TranscriptSubmissionItem {
  rank: number;
  seat: number;
  name: string;
  finalAnswer: string;
  finalMs?: number;
  previousAnswer?: string;
  previousMs?: number;
  /** All attempts from 1st to last (shown in "Chi tiết" transcript mode) */
  allAttempts: AnswerAttempt[];
  isCorrect?: boolean;
  correct?: boolean;
  pointsAwarded?: number;
  noAnswer?: boolean;
}

export interface OlympiaTranscriptEntry {
  seq: number;
  at: number;
  round: RoundId | "system";
  roundLabel: string;
  segmentLabel: string;
  /** "question" | "package" | "package_select" | "cnv_bell" | "score_adjust" */
  entryKind: "question" | "package" | "package_select" | "cnv_bell" | "score_adjust";
  questionNumber?: number;
  questionText?: string;
  correctAnswer?: string;
  subject?: string;
  kdZone?: KdZoneId;
  vdZone?: VdZoneId;
  mediaUrl?: string;
  media?: string;
  /** Active contestant seat (for solo KD or VeDich owner) */
  actorSeat?: number;
  actorName?: string;
  /** Main buzzer / responder seat & name */
  buzzedSeat?: number;
  buzzedName?: string;
  /** VeDich chosen package point array (e.g. [20, 30, 20] or [10, 10, 20, 20]) */
  packageChoices?: number[];
  packagePoints?: number[];
  packageLabel?: string;
  /** Point value of the question in VeDich/KD/VCNV */
  selectedPoints?: number;
  questionPoints?: number;
  hopeStar?: boolean;
  /** Buzzer sequence for shared KD, VCNV CNV bell, VeDich steal, CauHoiPhu */
  buzzerEvents?: TranscriptBuzzerItem[];
  /** Ranked submissions for VCNV & TangToc (contains finalAnswer, previousAnswer, and allAttempts[]) */
  submissions?: TranscriptSubmissionItem[];
  verdict?:
    | "correct"
    | "wrong"
    | "stealCorrect"
    | "steal_correct"
    | "stealWrong"
    | "steal_wrong"
    | "noSteal"
    | "skipped"
    | "skip"
    | "graded"
    | "info";
  scoreChanges?: Record<number, number>;
  scoresAfter?: Record<number, number>;
  scoresSnapshot?: Record<number, number>;
  note?: string;
}

export type LobbyPhase = "lobby" | "playing" | "finished";

export type OlympiaRightScreenMode =
  | "auto"
  | "roundTitle"
  | "logo"
  | "question"
  | "scoreboard"
  | "roundGraphics"
  | "camera";

export interface OlympiaState {
  code: string;
  name?: string;
  rulesetId: RulesetId;
  o22Quarter?: O22Quarter;
  /** Tăng Tốc video playback on contestant devices: false (default/Sandbox) = Display-only, true = synced alongside Display */
  tangTocVideoOnPlayer?: boolean;
  /** Host manual global overlay hide toggle (legacy alias synced with graphicsOnAir) */
  manualHideOverlay?: boolean;
  /** Unified Broadcast Graphics Master Bus state (DSK): true = ON AIR, false = OFF AIR */
  graphicsOnAir?: boolean;
  /** Whether the latest graphicsOnAir change came from automatic broadcast cue or Host manual switch */
  graphicsSource?: "auto" | "manual";
  /** Season-independent Câu hỏi phụ question limit: 3 (max 3 questions) or "unlimited" */
  chpQuestionLimit?: ChpQuestionLimit;
  rounds: RoundId[]; // selected rounds in canonical order (excl. CHP)
  stage: LobbyPhase;
  seatCount?: number;
  seats: Seat[];
  joinRequests?: JoinRequest[]; // Yêu cầu đăng ký vị trí chờ Host phê duyệt
  /** index into `roundsPlan` */
  roundIdx: number;
  roundsPlan: RoundId[]; // rounds + cauHoiPhu at the end (played only on tie or when forced)
  currentRound: RoundId | null;
  roundStatus: Record<RoundId, RoundStatus>;
  banner: string | null; // section title screen
  /** Tăng mỗi lần mở intro phần thi (kể cả bấm lại cùng vòng) → token chống lệnh banner:hide cũ/trùng */
  bannerSeq?: number;
  /** Mốc server khi intro phần thi bắt đầu */
  bannerStartedAt?: number | null;
  /** Mốc server khi intro kết thúc (mốc 0 của chuỗi camera đầu phần thi) */
  roundIntroDoneAt?: number | null;
  entranceState?: ContestantEntranceState | null; // Hoạt cảnh thí sinh chào sân (từ sau cổng vòm xuống cầu thang)
  entranceCompleted?: boolean; // Đánh dấu đã hoàn thành hoạt cảnh chào sân (tất cả thí sinh đã bước xuống bục)
  /** Mốc thời gian bắt đầu nhạc giới thiệu thí sinh (`contestant_intro`) để Auto-Host đợi phát trọn vẹn bản nhạc */
  lastEntranceStartedAt?: number | null;
  introTimer?: TimerState | null; // opening show intro countdown timer (5s)
  introStandby?: boolean; // Trạng thái chờ mở màn trang trọng trước khi Host bấm [Vào Vòng Khởi Động]
  showScoreboard?: boolean; // toggle full scoreboard overlay on DisplayScreen
  waitingBgm?: boolean; // whether waiting BGM is active
  kdIntroTimer?: TimerState | null; // prelude timer (3.5s) for KhoiDong
  vdPackageTimer?: TimerState | null; // delay timer (~1.8s) after package confirmation
  khoiDong: KhoiDongState | null;
  vcnv: VcnvState | null;
  tangToc: TangTocState | null;
  veDich: VeDichState | null;
  cauHoiPhu: CauHoiPhuState | null;
  cue: Cue | null;
  cueSeq: number;
  version: number;
  /** server clock at serialization — clients compute offset */
  now: number;
  log: string[];
  /** Normalized question strings opened during the match so the bank can mark them as used */
  openedQuestionKeys?: string[];
  kdFinishTurnPan?: "both" | "left" | "right";
  /** Structured match transcript supporting both "Rút gọn" and "Chi tiết" modes */
  transcript?: OlympiaTranscriptEntry[];
  /** Host-controlled stage graphics overlay on DisplayScreen */
  showStageGraphics?: boolean;
  /** Active 3D studio camera preset index (1=Wide, 2=Contestants, 3=MC, 4=Laurel, 5-8=Seat 1-4, 9=Overhead, 10=LED) */
  studioCamera?: number;
  /** Manual camera override — when true, auto-camera is suppressed until host manually changes again */
  studioCameraManual?: boolean;
  /** When true (default), Mixer camera cuts to scenic overview angles (C1/C2/C4/C9/C14) also toggle DSK off at 0ms */
  studioCameraSceneSync?: boolean;
  /** Per-camera interactive PTZ adjustments (yaw, pitch, zoom, panX, panY) */
  studioCameraPtz?: Record<number, StudioCameraPTZ>;
  /** Display overlay mode: "LOWER_THIRD" (1/3 bottom question overlay) or "FULLSCREEN" (centered 2D modal overlay) */
  overlayMode?: "LOWER_THIRD" | "FULLSCREEN";
  /** Broadcast Theme: "v3_arrow" (Econova Chevron Arrow Lower-Third) or "o26_classic" (Authentic VTV3 Chalkboard) */
  themeMode?: "v3_arrow" | "o26_classic";
  /** Whether question subject/topic badge should be displayed on broadcast graphics across rounds */
  showSubject?: boolean;
  /** Buzzer test mode across rounds with buzzers */
  bellTestMode?: boolean;
  bellTestLogs?: { seat: number; at: number; order: number }[];
  /** Right LED screen content mode: "auto" | "roundTitle" | "logo" | "question" | "scoreboard" | "roundGraphics" | "camera" */
  rightScreenMode?: OlympiaRightScreenMode;
  /** Overall Summary Mode setting: "graphic" (2D scoreboard) | "cinematic_o27" (3D contestant close-ups from lowest to highest score) */
  summaryMode?: "graphic" | "cinematic_o27";
  /** State for the lower-third sequence summarizing contestant points from lowest to highest */
  summaryState?: OlympiaSummaryState | null;
  /** Round keys ("round:roundIdx") whose end-of-round score summary has already been started/completed */
  summaryCompletedRounds?: string[];
  /** Manual Video Control (For Khởi Động, VCNV, Về Đích, Câu Hỏi Phụ) */
  manualMediaState?: {
    isOpen: boolean;
    isPlaying: boolean;
  };
  /** Manual Audio Mode: when true, automatic cues are suppressed and host controls playback manually */
  manualAudioMode?: boolean;
  /** TTS synchronization settings (authoritative on server, spoken on DisplayScreen only) */
  ttsSettings?: TtsSettingsState;
  /** Custom editable TTS script templates and MC voice customizations */
  customTtsScripts?: CustomTtsScriptConfig | null;
  /** Whether the automatic 3s lobby greeting has been triggered in the current room */
  lobbyGreetingTriggered?: boolean;
  /** Latest TTS command event issued by Host / engine */
  ttsCommand?: TtsCommandEvent | null;
  /** Monotonic sequence counter for ttsCommand */
  ttsSeq?: number;
  /** Deferred VCNV keyword win waiting for Display TTS completion or 15s fallback */
  pendingCnvWin?: PendingCnvWinState | null;
  /** Post-match 3D Victory Podium awards ceremony state */
  awardsState?: OlympiaAwardsState | null;
}

export type TtsCommandAction =
  | "lobby_greeting"
  | "opening_duo"
  | "contestant_intro"
  | "round_intro"
  | "reread_question"
  | "ve_dich_steal_call"
  | "hype_filler"
  | "explain_answer"
  | "cnv_result"
  | "score_summary"
  | "final_awards"
  | "closing_farewell"
  | "test_voices"
  | "custom"
  | "advance"
  | "stop";

export type McVoiceCloneProvider =
  | "local_profile"
  | "elevenlabs"
  | "fish_audio"
  | "openai_compat"
  | "fpt_ai"
  | "viettel_ai"
  | "zalo_ai"
  | "google_cloud"
  | "custom_http";

export interface McVoiceCloneConfig {
  enabled: boolean;
  provider: McVoiceCloneProvider;
  profileId?: string;
  voiceId?: string;
  model?: string;
  responseFormat?: "mp3" | "wav" | "opus";
  speed?: number;
  sampleUrl?: string;
  sampleName?: string;
  endpointUrl?: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  targetPitchHz?: number;
  pitchRatio?: number;
  updatedAt?: number;
}

export interface SavedVoiceProfile {
  id: string;
  name: string;
  roleHint?: "khanh_vy" | "ngoc_huy";
  provider: McVoiceCloneProvider;
  voiceId?: string;
  sampleUrl?: string;
  sampleName?: string;
  endpointUrl?: string;
  hasApiKey?: boolean;
  targetPitchHz?: number;
  pitchRatio?: number;
  durationMs?: number;
  createdAt: number;
  updatedAt: number;
}

export interface McVoiceCustomization {
  pitch?: number;
  rate?: number;
  voiceURI?: string;
  voiceName?: string;
  clone?: McVoiceCloneConfig;
}

export interface CustomTtsScriptConfig {
  lobbyGreeting?: string[];
  openingDuo?: { khanhVy: string; ngocHuy: string };
  contestantIntroPattern?: string;
  roundIntros?: Record<string, string>;
  correctResponses?: string[];
  wrongResponses?: string[];
  postMatchOpening?: string;
  awardTiers?: {
    third?: string;
    second?: string;
    first?: string;
  };
  closingFarewell?: string[];
  mcVoiceConfig?: {
    khanhVy?: McVoiceCustomization;
    ngocHuy?: McVoiceCustomization;
    khanh_vy?: McVoiceCustomization;
    ngoc_huy?: McVoiceCustomization;
  };
}

export interface TtsSettingsState {
  enabled: boolean;
  baseRate: number;
}

export interface TtsCommandEvent {
  seq: number;
  action: TtsCommandAction;
  issuedAt: number;
  round?: RoundId;
  text?: string;
  role?: "khanh_vy" | "ngoc_huy";
  skipAnimation?: boolean;
  meta?: Record<string, unknown>;
}

export interface PendingCnvWinState {
  seatId: number;
  seatName: string;
  keyword: string;
  requestedAt: number;
  seq: number;
}

export type OlympiaAwardTier = "third" | "second" | "first";

export interface OlympiaAwardsState {
  active: boolean;
  startedAt: number;
  revealedTiers: OlympiaAwardTier[];
  activeTier: OlympiaAwardTier | null;
  seatWalkStartedAt: Record<number, number>;
  tiers: {
    first: number[];
    second: number[];
    third: number[];
  };
  cameraMode: "auto" | "mc" | "podium_wide" | "podium_close";
  laurelCrowned: boolean;
  concluded?: boolean;
  concludedAt?: number;
}

export interface OlympiaSummaryState {
  active: boolean;
  round?: string | null;
  isPostMatch?: boolean;
  currentIndex: number;
  orderedSeats: number[];
  seatRanks?: Record<number, number>;
  focusTarget?: "mc" | "contestant";
  isAuto: boolean;
  isFullscreen?: boolean;
  startedAt?: number;
  lastAdvanceAt?: number;
  mode?: "graphic" | "cinematic_o27";
  holdDurationMs?: number;
  seatEnteredAt?: number;
}

export type HostAction = { type: string; [k: string]: unknown };

export interface StudioCameraPTZ {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * Maps seat index (0..7) to 3D Studio Camera preset ID without colliding with C9..C15:
 * - Seats 0..3 -> CAM 5..8 (TS 1..4)
 * - Seats 4..7 -> CAM 25..28 (TS 5..8)
 */
export function seatToStudioCamera(seat: number): number {
  const safe = Math.max(0, Math.floor(seat));
  return safe < 4 ? 5 + safe : 25 + (safe - 4);
}

/**
 * Determines whether End-of-Round / End-of-Match Score Summary (`Tổng kết điểm - Phím B`) is allowed.
 * Strictly blocked during Lobby, Opening Intro, Contestant Entrance, and mid-round active gameplay
 * to prevent state & contestant camera conflicts.
 */
export function canStartScoreSummary(st: OlympiaState | null | undefined): boolean {
  if (!st) return false;
  if (st.stage === "lobby") return false;
  if (st.introTimer != null) return false;
  if (st.entranceState?.active) return false;
  if (st.stage === "finished") return true;
  if (st.stage !== "playing" || !st.currentRound) return false;

  const r = st.currentRound;
  if (st.roundStatus?.[r] === "done") return true;

  if (r === "vcnv" && st.vcnv) {
    const v = st.vcnv;
    if (v.phase === "done" || v.solvedBy != null) return true;
    const allRowsFinished =
      v.rows.length > 0 && v.rows.every((row) => row.opened || row.wrong);
    const centerFinished = !v.centerQuestion || v.centerOpened || v.centerWrong;
    if (allRowsFinished && centerFinished && v.phase === "grid") return true;
    const activeCount = st.seats.filter((s) => s.approved !== false && (s.name || s.playerKey)).length || st.seats.length;
    if (activeCount > 0 && v.eliminatedSeats.length >= activeCount && v.bells.length === 0 && v.phase === "grid") {
      return true;
    }
  }

  if (
    r === "tangToc" &&
    st.tangToc != null &&
    st.tangToc.questions.length > 0 &&
    st.tangToc.qIdx >= st.tangToc.questions.length - 1 &&
    st.tangToc.phase === "graded"
  ) {
    return true;
  }

  if (
    r === "veDich" &&
    st.veDich != null &&
    st.veDich.order.length > 0 &&
    st.veDich.turnIdx >= st.veDich.order.length - 1 &&
    st.veDich.phase === "seatDone"
  ) {
    return true;
  }

  if (
    r === "cauHoiPhu" &&
    st.cauHoiPhu != null &&
    (st.cauHoiPhu.phase === "done" || st.cauHoiPhu.winner != null)
  ) {
    return true;
  }

  return false;
}
