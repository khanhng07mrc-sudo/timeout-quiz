// Olympia game engine — pure state machine (no sockets, no I/O). Fully unit-testable.
import { SAMPLE_QUESTION_SET } from "./sample-questions";
import { RULESETS, cnvPointsFor, defaultChpQuestionLimitForRuleset, tangTocCentiseconds, tangTocTierPoints, turnsO22 } from "./rulesets";
import {
  getVideoPoolEntryById,
  resolveTangTocDeckForRuleset,
  videoPoolEntryToTangTocQuestion,
} from "./tangtoc-video-pool";
import { buildBalancedKhoiDongQueues, pickBalancedVeDichPackage, tagQAWithAI, normKey } from "./ai-classifier";
import { getEntranceStepThresholdMs } from "./entrance-geometry";
import {
  KHOI_DONG_SUBJECTS,
  MAX_SEATS,
  ROUND_ORDER,
  ROUND_LABELS,
  canStartScoreSummary,
  seatToStudioCamera,
  type CauHoiPhuState,
  type ChpQuestionLimit,
  type ContestantGestureType,
  type HostAction,
  type KdSegmentDef,
  type KhoiDongState,
  type O22Quarter,
  type OlympiaAwardTier,
  type OlympiaAwardsState,
  type OlympiaConfig,
  type OlympiaQuestionSet,
  type OlympiaRuleset,
  type OlympiaState,
  type OlympiaSummaryState,
  type OlympiaTranscriptEntry,
  type QA,
  type RoundId,
  type RulesetId,
  type Seat,
  type StudioCameraPTZ,
  type TangTocState,
  type TimerState,
  type TranscriptBuzzerItem,
  type TranscriptSubmissionItem,
  type TtsCommandAction,
  type VcnvState,
  type VeDichQuestion,
  type VeDichState,
} from "./types";

const VALID_TTS_ACTIONS = new Set<TtsCommandAction>([
  "lobby_greeting",
  "opening_duo",
  "contestant_intro",
  "round_intro",
  "reread_question",
  "ve_dich_steal_call",
  "hype_filler",
  "explain_answer",
  "cnv_result",
  "score_summary",
  "final_awards",
  "closing_farewell",
  "test_voices",
  "custom",
  "advance",
  "stop",
]);

function summaryCameraForState(sm: NonNullable<OlympiaState["summaryState"]>, seatId: number | undefined): number {
  if (sm.focusTarget === "mc" || seatId == null) return 3;
  if (sm.mode === "graphic") return seatToStudioCamera(seatId);
  return sm.isFullscreen ? 10 : seatToStudioCamera(seatId);
}

function hasTopTieForSummary(st: OlympiaState): boolean {
  const active = st.seats.filter((s) => s.name && s.approved !== false);
  if (active.length < 2) return false;
  const max = Math.max(...active.map((s) => s.score));
  return active.filter((s) => s.score === max).length >= 2;
}

export function isPostMatchSummaryContext(st: OlympiaState): boolean {
  if (st.stage === "finished") return true;
  if (
    st.currentRound === "cauHoiPhu" &&
    (st.cauHoiPhu?.winner != null || st.cauHoiPhu?.phase === "done" || st.roundStatus?.cauHoiPhu === "done")
  ) {
    return true;
  }
  if (st.currentRound === "veDich" && canStartScoreSummary(st)) {
    const chpPending =
      st.roundsPlan?.includes("cauHoiPhu") &&
      st.roundStatus?.cauHoiPhu === "pending" &&
      hasTopTieForSummary(st);
    return !chpPending;
  }
  return false;
}

export function computeFinalSeatRanks(st: OlympiaState): Record<number, number> {
  const active = st.seats.filter((s) => s.name && s.approved !== false);
  const chpWinner = st.cauHoiPhu?.winner ?? null;
  const sorted = [...active].sort((a, b) => {
    const aw = chpWinner != null && a.id === chpWinner ? 1 : 0;
    const bw = chpWinner != null && b.id === chpWinner ? 1 : 0;
    if (aw !== bw) return bw - aw;
    if (a.score !== b.score) return b.score - a.score;
    return a.id - b.id;
  });
  const ranks: Record<number, number> = {};
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (i === 0) {
      ranks[cur.id] = 1;
    } else {
      const prev = sorted[i - 1];
      const prevIsChpWinner = chpWinner != null && prev.id === chpWinner;
      const curIsChpWinner = chpWinner != null && cur.id === chpWinner;
      if (!prevIsChpWinner && !curIsChpWinner && cur.score === prev.score) {
        ranks[cur.id] = ranks[prev.id];
      } else {
        ranks[cur.id] = i + 1;
      }
    }
  }
  return ranks;
}

// ── timers ──
export const mkTimer = (ms: number): TimerState => ({ totalMs: ms, remainingMs: ms, startedAt: null });
export const timerRemaining = (t: TimerState, now: number): number =>
  t.startedAt == null ? t.remainingMs : Math.max(0, t.remainingMs - (now - t.startedAt));
const timerRunning = (t: TimerState) => t.startedAt != null;
const startTimer = (t: TimerState, now: number) => {
  if (t.startedAt == null && t.remainingMs > 0) t.startedAt = now;
};
const pauseTimer = (t: TimerState, now: number) => {
  if (t.startedAt != null) {
    t.remainingMs = timerRemaining(t, now);
    t.startedAt = null;
  }
};
const resetTimer = (t: TimerState, ms?: number) => {
  if (ms != null) t.totalMs = ms;
  t.remainingMs = t.totalMs;
  t.startedAt = null;
  t.finishedAt = null;
};
export const finishTimer = (t: TimerState) => {
  t.remainingMs = 0;
  t.startedAt = null;
};

export function normalizeAnswer(s: string): string {
  return (s || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.,;:!?'"“”‘’()\-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses raw VCNV answer text, separating the primary keyword from candidate synonyms
 * (e.g. "NẠP XẢ (Chấp nhận SẠC XẢ hoặc TÍCH XẢ)").
 * Enforces the two VCNV rules:
 * 1. Must be an absolute synonym / replacement keyword.
 * 2. Character length (excluding spaces) must EXACTLY equal the primary keyword length.
 */
/**
 * Cleans a VCNV row or keyword answer per user rule:
 * 1. Strips any parenthetical note e.g. (...) or [...] or {...}
 * 2. Removes all whitespace (\s)
 * 3. Strips forbidden bracket characters: '(', ')', '[', ']', '{', '}'
 * 4. Preserves ALL other characters (letters, digits, punctuation/special characters).
 */
/**
 * Strips trailing letter count annotations like "(9 chữ cái)", "(4 chữ cái)?", "(7 chữ cái)."
 * from VCNV question strings while cleanly preserving terminal punctuation (?, .).
 */
export function stripVcnvLetterCount(text: string): string {
  if (!text) return "";
  return text
    .replace(
      /\s*[([]\s*(?:gồm\s*)?\d+\s*(?:chữ\s*cái|kí\s*tự|ký\s*tự|chữ\s*số|chữ|ô\s*chữ|tiếng|chu\s*cai|ky\s*tu)\s*[)\]](\s*[.?:!]?)\s*$/i,
      "$1"
    )
    .trim();
}

export function cleanVcnvWord(raw: string): string {
  if (!raw) return "";
  const idx = raw.search(/[\(\[\{]/);
  const primary = idx !== -1 ? raw.slice(0, idx).trim() : raw.trim();
  return primary.replace(/[\s\(\)\[\]\{\}]/g, "");
}

/**
 * Quy ước chuẩn hiển thị đơn vị số lượng cho VCNV:
 * - "chữ cái": Dành cho từ khoá chỉ có chữ.
 * - "chữ số": Dành cho từ khoá chỉ có chữ số.
 * - "ký tự": Khi kết hợp ít nhất 2 trong 3 yếu tố: chữ cái, chữ số, ký tự đặc biệt.
 */
export function getVcnvUnit(raw: string): "chữ cái" | "chữ số" | "ký tự" {
  if (!raw) return "chữ cái";
  const clean = cleanVcnvWord(raw);
  if (!clean) return "chữ cái";
  const hasLetters = /\p{L}/u.test(clean);
  const hasDigits = /\p{N}/u.test(clean);
  const hasSpecial = /[^\p{L}\p{N}]/u.test(clean);

  const categories = (hasLetters ? 1 : 0) + (hasDigits ? 1 : 0) + (hasSpecial ? 1 : 0);
  if (categories >= 2) return "ký tự";
  if (hasDigits && !hasLetters && !hasSpecial) return "chữ số";
  return "chữ cái";
}

export function parseVcnvAnswer(raw: string): { primary: string; acceptedAnswers: string[] } {
  if (!raw) return { primary: "", acceptedAnswers: [] };
  const trimmed = raw.trim();
  const parenMatch = trimmed.match(/^([^()]+)\s*\(([^()]+)\)\s*$/);
  let primary = trimmed;
  const candidates: string[] = [];

  if (parenMatch) {
    primary = parenMatch[1].trim();
    let note = parenMatch[2].trim();
    note = note.replace(/^(chấp nhận cả|chấp nhận|hoặc|đáp án khác|đồng nghĩa)[:\s]*/i, "");
    const parts = note.split(/\s*(?:hoặc|hay|,|;|\/)\s*/i);
    for (const p of parts) {
      const c = p.trim();
      if (c && c.toLowerCase() !== primary.toLowerCase()) {
        candidates.push(c);
      }
    }
  } else if (trimmed.includes("/")) {
    const parts = trimmed.split(/\s*\/\s*/);
    primary = parts[0].trim();
    for (let i = 1; i < parts.length; i++) {
      const c = parts[i].trim();
      if (c) candidates.push(c);
    }
  }

  const primaryCharLen = cleanVcnvWord(primary).length;
  const validAlternates = candidates.filter((cand) => {
    const candLen = cleanVcnvWord(cand).length;
    return candLen === primaryCharLen;
  });

  return { primary, acceptedAnswers: validAlternates };
}

/**
 * Returns a set of normalized valid answers for a VCNV row or center question,
 * guaranteeing all accepted answers have the EXACT same non-space character length as primary.
 */
export function getVcnvValidAnswerSet(
  rawOrPrimary: string,
  extraAccepted?: string[]
): { primary: string; validNorms: Set<string>; charLength: number } {
  const parsed = parseVcnvAnswer(rawOrPrimary);
  const primary = parsed.primary || rawOrPrimary;
  const charLength = cleanVcnvWord(primary).length;

  const combined = [
    primary,
    ...(extraAccepted ?? []),
    ...parsed.acceptedAnswers,
  ];

  const validNorms = new Set<string>();
  for (const ans of combined) {
    if (!ans) continue;
    // Strict Condition 2: Exact character length equality
    if (cleanVcnvWord(ans).length === charLength) {
      const norm = normalizeAnswer(ans);
      if (norm) validNorms.add(norm);
    }
  }

  return { primary, validNorms, charLength };
}


export type ActionResult = { ok: true } | { ok: false; error: string };
const OK: ActionResult = { ok: true };
const fail = (error: string): ActionResult => ({ ok: false, error });

const emptyRoundStatus = (): Record<RoundId, "pending" | "active" | "done"> => ({
  khoiDong: "pending",
  vcnv: "pending",
  tangToc: "pending",
  veDich: "pending",
  cauHoiPhu: "pending",
});

export function sortRounds(rounds: RoundId[]): RoundId[] {
  const set = new Set(rounds);
  if (set.size === 1 && set.has("cauHoiPhu")) return ["cauHoiPhu"];
  return ROUND_ORDER.filter((r) => r !== "cauHoiPhu" && set.has(r));
}

export class OlympiaGame {
  state: OlympiaState;
  readonly config: OlympiaConfig;
  ruleset: OlympiaRuleset;

  constructor(code: string, config: OlympiaConfig, now = Date.now()) {
    this.config = config;
    if (!this.config.questionSet) {
      this.config.questionSet = SAMPLE_QUESTION_SET;
    }
    this.ruleset = RULESETS[config.rulesetId] ?? RULESETS.O26;
    const isStandaloneChp = !!config.standaloneChp || (config.rounds?.length === 1 && config.rounds[0] === "cauHoiPhu");
    const rounds = isStandaloneChp ? ["cauHoiPhu" as RoundId] : sortRounds(config.rounds);
    const seatCount = config.chpContestants && config.chpContestants.length >= 2
      ? Math.max(2, Math.min(MAX_SEATS, config.chpContestants.length))
      : config.seatCount
      ? Math.max(2, Math.min(MAX_SEATS, config.seatCount))
      : (config.teams && config.teams.length > 0)
      ? Math.max(2, Math.min(MAX_SEATS, config.teams.length))
      : MAX_SEATS;
    const initialChpLimit: ChpQuestionLimit =
      config.chpQuestionLimit === "unlimited" || config.chpQuestionLimit === 3
        ? config.chpQuestionLimit
        : defaultChpQuestionLimitForRuleset(this.ruleset.id);
    this.state = {
      code,
      name: config.name,
      rulesetId: this.ruleset.id,
      themeMode: "o26_classic",
      o22Quarter: config.o22Quarter ?? 1,
      chpQuestionLimit: initialChpLimit,
      rounds,
      stage: "lobby",
      seatCount,
      seats: Array.from({ length: seatCount }, (_, i) => {
        const chpContestant = config.chpContestants?.[i];
        const team = config.teams?.[i];
        const initialScore = chpContestant?.score ?? config.seatInitialScores?.[i] ?? 0;
        const initialGender = chpContestant?.gender ?? team?.gender ?? config.seatGenders?.[i];
        if (chpContestant) {
          return {
            id: i,
            name: chpContestant.name || `Thí sinh ${i + 1}`,
            gender: initialGender,
            playerKey: `chp_${code}_seat_${i}`,
            connected: true,
            score: initialScore,
          };
        }
        if (team) {
          return {
            id: i,
            name: team.name || `Thí sinh ${i + 1}`,
            gender: initialGender,
            playerKey: `sandbox_${code}_seat_${i}`,
            connected: true,
            score: initialScore,
          };
        }
        return {
          id: i,
          name: "",
          gender: initialGender,
          playerKey: null,
          connected: false,
          score: initialScore,
        };
      }),
      roundIdx: -1,
      roundsPlan: isStandaloneChp ? ["cauHoiPhu"] : [...rounds, "cauHoiPhu"],
      currentRound: null,
      roundStatus: emptyRoundStatus(),
      banner: null,
      bannerSeq: 0,
      bannerStartedAt: null,
      roundIntroDoneAt: null,
      showStageGraphics: false,
      khoiDong: null,
      vcnv: null,
      tangToc: null,
      veDich: null,
      cauHoiPhu: null,
      entranceCompleted: false,
      summaryMode: config.summaryMode || "cinematic_o27",
      cue: config.playIntroOnCreate !== false ? { id: 1, sound: "6_NhacKhac/show_intro", kind: "sound" } : null,
      cueSeq: config.playIntroOnCreate !== false ? 1 : 0,
      version: 0,
      now,
      log: [],
      openedQuestionKeys: [],
      transcript: [],
      ttsSettings: {
        enabled: config.ttsEnabled ?? true,
        baseRate: 1.0,
      },
      ttsCommand: null,
      ttsSeq: 0,
      pendingCnvWin: null,
      awardsState: null,
    };
  }

  // ── helpers ──
  private seatName(id: number): string {
    return this.seat(id)?.name || `Ghế ${id + 1}`;
  }

  private pushTranscript(entry: Omit<OlympiaTranscriptEntry, "seq" | "scoresAfter">) {
    if (!this.state.transcript) this.state.transcript = [];
    const scoresAfter: Record<number, number> = {};
    for (const id of this.activeSeatIds) {
      scoresAfter[id] = this.seat(id)?.score ?? 0;
    }
    this.state.transcript.push({
      ...entry,
      seq: this.state.transcript.length + 1,
      scoresAfter,
    });
  }

  private recordOpenedQuestion(qText?: string) {
    if (!qText) return;
    const clean = qText.trim();
    if (!clean) return;
    if (!this.state.openedQuestionKeys) this.state.openedQuestionKeys = [];
    if (!this.state.openedQuestionKeys.includes(clean)) {
      this.state.openedQuestionKeys.push(clean);
    }
  }
  /** Chuẩn hoá nội dung câu hỏi/đáp án để so sánh trùng lặp (bỏ dấu câu, khoảng trắng, chữ hoa). */
  private normQ(s?: string): string {
    return (s ?? "").toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "").trim();
  }

  /**
   * Tập hợp câu hỏi / đáp án ĐÃ MỞ trong trận (mọi vòng) + các câu đã được chiếm chỗ ở vòng khác.
   * - openedQ / openedA: đã hiển thị cho khán giả → tuyệt đối không được lặp lại.
   * - reservedQ: đã được xếp sẵn cho vòng khác (VCNV, Tăng Tốc, gói Về Đích đã bốc) → chỉ dùng khi hết lựa chọn.
   */
  private duplicateGuard(): { openedQ: Set<string>; openedA: Set<string>; reservedQ: Set<string> } {
    const qs = this.config.questionSet;
    const openedQ = new Set<string>((this.state.openedQuestionKeys ?? []).map((k) => this.normQ(k)));
    const openedA = new Set<string>();
    const reservedQ = new Set<string>();

    const scan = (text?: string, ans?: string) => {
      if (!text) return;
      if (openedQ.has(this.normQ(text))) {
        const a = this.normQ(ans);
        if (a) openedA.add(a);
      }
    };
    for (const item of qs.khoiDong.shared ?? []) scan(item.q, item.a);
    for (const list of Object.values(qs.khoiDong.solo ?? {})) for (const item of list) scan(item.q, item.a);
    for (const list of Object.values(qs.veDich ?? {})) for (const item of list) scan(item.q, item.a);
    for (const item of qs.cauHoiPhu ?? []) scan(item.q, item.a);
    for (const t of qs.tangToc ?? []) scan(t.q, (t as any).answer || (t as any).a);

    for (const t of qs.tangToc ?? []) if (t.q) reservedQ.add(this.normQ(t.q));
    for (const row of qs.vcnv?.rows ?? []) if (row.hint) reservedQ.add(this.normQ(row.hint));
    if (qs.vcnv?.centerQuestion?.q) reservedQ.add(this.normQ(qs.vcnv.centerQuestion.q));
    const vd = this.state.veDich;
    if (vd) {
      for (const k of vd.usedKeys ?? []) if (!k.startsWith("ans:")) reservedQ.add(this.normQ(k));
      for (const pkg of Object.values(vd.packages ?? {})) {
        for (const p of pkg ?? []) if (p?.q?.q) reservedQ.add(this.normQ(p.q.q));
      }
    }
    return { openedQ, openedA, reservedQ };
  }

  private cue(
    sound: string,
    kind: "sound" | "bgm" | "stop" | "pause_bgm" | "resume_bgm" = "sound",
    pan?: "both" | "left" | "right",
    bgmSound?: string,
    isManual?: boolean,
    playbackRate?: number
  ) {
    if (this.state.manualAudioMode && !isManual && kind !== "stop") {
      return;
    }
    this.state.cueSeq += 1;
    this.state.cue = {
      id: this.state.cueSeq,
      sound,
      kind,
      pan,
      bgmSound,
      isManual,
      ...(playbackRate != null ? { playbackRate } : {}),
    };
  }
  private undoHistory: string[] = [];

  private nextTtsSeq(): number {
    this.state.ttsSeq = (this.state.ttsSeq ?? 0) + 1;
    return this.state.ttsSeq;
  }
  private emitTtsStop(now: number, reason: string, immediate = true) {
    const st = this.state;
    st.ttsCommand = {
      seq: this.nextTtsSeq(),
      action: "stop",
      issuedAt: now,
      round: st.currentRound ?? undefined,
      meta: { immediate, reason },
    };
  }
  private focusPostMatchSeat(sm: OlympiaSummaryState, idx: number, now: number) {
    const st = this.state;
    const seatId = sm.orderedSeats[idx];
    sm.currentIndex = idx;
    sm.focusTarget = "contestant";
    sm.lastAdvanceAt = now;
    sm.seatEnteredAt = now;
    st.studioCamera = sm.isFullscreen ? 10 : seatToStudioCamera(seatId);
    st.studioCameraManual = false;
    const rank = sm.seatRanks?.[seatId] ?? 4;
    const playbackRate =
      rank <= 4 ? 1.0 : Math.max(0.92, +(1.0 - (rank - 4) * 0.02).toFixed(2));
    this.cue(
      `6_NhacKhac/summary_rank_${Math.min(4, rank)}`,
      "sound",
      undefined,
      undefined,
      undefined,
      playbackRate
    );
    if (st.ttsSettings?.enabled !== false) {
      const seq = this.nextTtsSeq();
      st.ttsCommand = {
        seq,
        action: "score_summary",
        issuedAt: now,
        round: st.currentRound ?? undefined,
        meta: {
          isPostMatch: true,
          focusTarget: "contestant",
          seatId,
          seatName: this.seatName(seatId),
          rank,
          score: this.seat(seatId)?.score ?? 0,
        },
      };
    }
  }
  private rotateVcnvSelectorSeat(v: VcnvState, advanceTurn: boolean) {
    const active = this.activeSeatIds;
    if (active.length === 0) return;
    const eligible = active.filter((id) => !v.eliminatedSeats.includes(id));
    const pool = eligible.length > 0 ? eligible : active;
    if (advanceTurn) {
      const curIdx = v.selectorSeat != null ? pool.indexOf(v.selectorSeat) : -1;
      v.selectorSeat =
        curIdx >= 0 ? pool[(curIdx + 1) % pool.length] : (pool[0] ?? 0);
      v.selectorTurnCount = (v.selectorTurnCount ?? 1) + 1;
    } else if (v.selectorSeat == null || !pool.includes(v.selectorSeat)) {
      const curActiveIdx = v.selectorSeat != null ? active.indexOf(v.selectorSeat) : -1;
      if (curActiveIdx >= 0) {
        let picked: number | undefined;
        for (let offset = 1; offset <= active.length; offset++) {
          const cand = active[(curActiveIdx + offset) % active.length];
          if (pool.includes(cand)) {
            picked = cand;
            break;
          }
        }
        v.selectorSeat = picked ?? pool[0] ?? 0;
      } else {
        v.selectorSeat = pool[0] ?? 0;
      }
    }
  }
  private commitPendingCnvWin(now: number) {
    const pending = this.state.pendingCnvWin;
    if (!pending) return;
    this.state.pendingCnvWin = null;
    this.commitCnvWin(pending.seatId, now);
  }
  private getVcnvMilestoneCount(v: NonNullable<OlympiaState["vcnv"]>) {
    const revealedRows = v.rows.filter((r, idx) =>
      Boolean(v.questionRevealedRows?.[idx] || r.opened || r.wrong)
    ).length;
    const centerRevealed = Boolean(v.centerQuestionRevealed || v.piecesRevealed?.[4]);
    return { revealedRows, centerRevealed };
  }

  private commitCnvWin(seat: number, now: number) {
    const v = this.state.vcnv;
    if (!v) return;
    const rs = this.ruleset;
    v.eliminatedSeats = v.eliminatedSeats.filter((id) => id !== seat);
    const { revealedRows, centerRevealed } = this.getVcnvMilestoneCount(v);
    v.openedCount = Math.max(v.openedCount, revealedRows);
    const pts = cnvPointsFor(rs, revealedRows, centerRevealed);
    this.addScore(seat, pts);
    v.solvedBy = seat;
    v.rows.forEach((r, i) => {
      r.opened = true;
      v.piecesRevealed[i] = true;
    });
    if (!v.centerQuestion) {
      v.centerQuestion = { q: "Câu hỏi gợi ý cuối cùng tại ô trung tâm", a: v.keyword };
    }
    v.centerOpened = true;
    v.piecesRevealed[4] = true;
    v.phase = "done";
    v.currentRow = 4;
    v.answersRevealed = false;
    this.state.roundStatus.vcnv = "done";
    this.state.pendingCnvWin = null;
    pauseTimer(v.timer, now);
    const buzzers: TranscriptBuzzerItem[] = v.bells.map((b, idx) => ({
      order: idx + 1,
      seat: b.seat,
      name: this.seatName(b.seat),
      note: b.before ? "Bấm trước khi lật đáp án hàng" : "Bấm sau khi lật đáp án hàng",
      verdict: b.seat === seat ? "correct" : undefined,
    }));
    if (!buzzers.some((b) => b.seat === seat)) {
      buzzers.push({ order: buzzers.length + 1, seat, name: this.seatName(seat), verdict: "correct" });
    }
    v.bells = [];
    this.pushTranscript({
      at: now,
      round: "vcnv",
      roundLabel: ROUND_LABELS.vcnv,
      segmentLabel: `Giải Chướng Ngại Vật (đã mở ${v.openedCount} hàng${v.centerOpened ? " + ô trung tâm" : ""})`,
      entryKind: "cnv_bell",
      questionText: "Từ khóa Chướng ngại vật",
      correctAnswer: v.keyword,
      actorSeat: seat,
      actorName: this.seatName(seat),
      selectedPoints: pts,
      buzzerEvents: buzzers,
      verdict: "correct",
      scoreChanges: { [seat]: pts },
    });
    this.cue("2_VuotChuongNgaiVat/cnv_correct");
  }
  private logMsg(msg: string) {
    this.state.log.push(msg);
    if (this.state.log.length > 80) this.state.log.shift();
  }
  get activeSeatIds(): number[] {
    return this.state.seats.filter((s) => s.name && s.approved !== false).map((s) => s.id);
  }
  private seat(id: number): Seat | undefined {
    return this.state.seats[id];
  }
  private addScore(id: number, delta: number) {
    const s = this.seat(id);
    if (!s) return;
    s.score = Math.max(0, s.score + delta);
    this.logMsg(`${s.name || "Ghế " + (id + 1)} ${delta >= 0 ? "+" : ""}${delta}`);
  }

  // ── lobby ──
  /** Player requests to reserve a specific seat. Returns seatId or -1 */
  requestSeat(
    name: string,
    seatId: number,
    playerKey: string,
    school?: string
  ): { ok: boolean; status?: "approved" | "pending"; seatId: number; error?: string } {
    if (seatId < 0 || seatId >= this.state.seats.length) {
      return { ok: false, error: "Vị trí ghế không hợp lệ", seatId: -1 };
    }

    const cleanName = (name || "").trim();
    const target = this.state.seats[seatId];
    const sbPrefix = `sandbox_${this.state.code}_seat_`;

    // 1. Reconnection Safeguard: Sandbox rooms/seats or reconnection of already approved player
    const isSandboxRoom =
      /^\d{6}$/.test(this.state.code) ||
      this.state.code.toLowerCase().includes("sandbox") ||
      this.state.code.toLowerCase().includes("offline") ||
      Boolean((this.config as any)?.sandbox);
    const isSamePlayer = Boolean(playerKey && target.playerKey === playerKey);
    const isSandbox = Boolean(playerKey && (playerKey.startsWith("sandbox_") || playerKey.startsWith(sbPrefix)));
    const isApprovedMatching = Boolean(
      target.approved &&
      (isSamePlayer || (cleanName && target.name.trim().toLowerCase() === cleanName.toLowerCase()))
    );

    if (isSandboxRoom || isSandbox || isSamePlayer || isApprovedMatching) {
      if (cleanName) target.name = cleanName;
      if (school) target.school = school.trim();
      target.playerKey = playerKey;
      target.approved = true;
      target.connected = true;
      this.touch(Date.now());
      return { ok: true, status: "approved", seatId };
    }

    // 2. Reject new registrations if stage is not lobby
    if (this.state.stage !== "lobby") {
      return { ok: false, error: "Trận đấu đã bắt đầu, không thể đăng ký", seatId: -1 };
    }

    if (!cleanName) {
      return { ok: false, error: "Vui lòng nhập họ và tên thí sinh", seatId: -1 };
    }

    // If the seat is already occupied by another approved player
    if (target.approved && target.playerKey && target.playerKey !== playerKey) {
      return { ok: false, error: `Vị trí ${seatId + 1} đã có thí sinh được phê duyệt`, seatId: -1 };
    }

    // Normal player flow: create or update join request
    if (!this.state.joinRequests) this.state.joinRequests = [];
    this.state.joinRequests = this.state.joinRequests.filter((r) => r.id !== playerKey);
    this.state.joinRequests.push({
      id: playerKey,
      name: cleanName,
      school: school?.trim(),
      seatId,
      requestedAt: Date.now(),
    });

    // Mark seat temporarily as pending for this player
    target.name = cleanName;
    if (school) target.school = school.trim();
    target.playerKey = playerKey;
    target.approved = false;
    target.connected = true;

    this.touch(Date.now());
    return { ok: true, status: "pending", seatId };
  }

  /** Reserve a seat for a player (supports backward compatibility and sandbox auto-join). */
  joinSeat(name: string, playerKey: string): number {
    const existing = this.state.seats.find((s) => s.playerKey === playerKey);
    if (existing) {
      existing.connected = true;
      if (name) existing.name = name;
      return existing.id;
    }
    const sbPrefix = `sandbox_${this.state.code}_seat_`;
    if (playerKey.startsWith(sbPrefix)) {
      const idx = Number(playerKey.slice(sbPrefix.length));
      if (idx >= 0 && idx < this.state.seats.length) {
        const target = this.state.seats[idx];
        target.playerKey = playerKey;
        if (name) target.name = name;
        target.connected = true;
        target.approved = true;
        return target.id;
      }
    }
    const normName = (name || "").trim().toLowerCase();
    if (normName) {
      const byAssignedName = this.state.seats.find(
        (s) => !s.playerKey && s.name.trim().toLowerCase() === normName
      );
      if (byAssignedName) {
        byAssignedName.playerKey = playerKey;
        byAssignedName.connected = true;
        byAssignedName.approved = true;
        return byAssignedName.id;
      }
    }
    if (this.state.stage !== "lobby") return -1;
    const free =
      this.state.seats.find((s) => !s.name) ??
      this.state.seats.find((s) => !s.playerKey);
    if (!free) return -1;
    free.name = name;
    free.playerKey = playerKey;
    free.connected = true;
    // For default join without host approval explicitly disabled, auto-approve if room allows
    free.approved = true;
    return free.id;
  }
  setConnected(seatId: number, connected: boolean) {
    const s = this.seat(seatId);
    if (s) s.connected = connected;
  }
  kickSeat(id: number) {
    const s = this.seat(id);
    if (!s) return;
    const oldKey = s.playerKey;
    s.name = "";
    s.school = undefined;
    s.playerKey = null;
    s.connected = false;
    s.approved = false;
    if (this.state.stage === "lobby") s.score = 0;
    if (this.state.joinRequests) {
      this.state.joinRequests = this.state.joinRequests.filter(
        (r) => r.seatId !== id && (!oldKey || r.id !== oldKey)
      );
    }
    this.touch(Date.now());
  }

  // ── tick (auto-expire timers) ──
  /** Returns true if state changed. */
  tick(now: number): boolean {
    const st = this.state;
    if (st.introTimer && !!st.introTimer && timerRunning(st.introTimer) && timerRemaining(st.introTimer, now) <= 0) {
      st.introTimer = null;
      this.touch(now);
      return true;
    }

    // Server safety fallback: auto-dismiss round intro banner after 10.5s if no Display dismissed it
    if (st.banner && st.bannerStartedAt && now - st.bannerStartedAt >= 10500) {
      const curRound = st.currentRound;
      st.banner = null;
      st.bannerStartedAt = null;
      st.roundIntroDoneAt = now;
      if (curRound && curRound !== "cauHoiPhu") {
        if (curRound === "khoiDong") {
          this.cue("1_KhoiDong/start_round");
        } else if (curRound === "vcnv") {
          this.cue("2_VuotChuongNgaiVat/start_round");
        } else if (curRound === "tangToc") {
          this.cue("3_TangToc/start_round");
        } else if (curRound === "veDich") {
          this.cue("4_VeDich/start_round");
        }
      }
      this.touch(now);
      return true;
    }

    // Server safety fallback: commit deferred VCNV keyword win after 15s if Display did not confirm TTS completion
    if (st.pendingCnvWin && now - st.pendingCnvWin.requestedAt >= 15000) {
      this.commitPendingCnvWin(now);
      this.touch(now);
      return true;
    }

    // Auto-advance contestant entrance synchronized with collision-free rear-corridor walk per seat
    if (st.entranceState && st.entranceState.active) {
      const elapsedForSeat = now - st.entranceState.seatStartedAt;
      const activeCount = Math.max(1, st.seats.length);
      const isLast = st.entranceState.currentSeatIdx >= activeCount - 1;
      const advanceThreshold = getEntranceStepThresholdMs(st.entranceState.currentSeatIdx, activeCount);
      if (elapsedForSeat >= advanceThreshold) {
        if (!isLast) {
          const nextIdx = st.entranceState.currentSeatIdx + 1;
          st.entranceState.currentSeatIdx = nextIdx;
          st.entranceState.seatStartedAt = now;
          if (!st.entranceState.seatStartTimes) {
            st.entranceState.seatStartTimes = [st.entranceState.startedAt];
          }
          st.entranceState.seatStartTimes[nextIdx] = now;
          this.touch(now);
          return true;
        } else {
          st.entranceState = null;
          st.entranceCompleted = true;
          st.introStandby = true;
          st.studioCamera = 3;
          st.studioCameraManual = false;
          // Do NOT emit cue("", "stop"): allow contestant_intro to play through its full ending chord
          this.touch(now);
          return true;
        }
      }
    }

    // Auto-advance summary sequence (O27: 1.5s zoom + holdDurationMs; Graphic: 3.5s for <=4 seats, faster for 5-8 seats)
    if (st.summaryState && st.summaryState.active && st.summaryState.isAuto) {
      const elapsed = now - (st.summaryState.lastAdvanceAt ?? now);
      const isO27 = st.summaryState.mode === "cinematic_o27";
      const holdMs = st.summaryState.holdDurationMs ?? 1500;
      const nSeats = st.summaryState.orderedSeats.length;
      const graphicStepMs = nSeats <= 4 ? 3500 : nSeats <= 6 ? 2600 : 2000;
      const stepDuration = isO27 ? (1500 + holdMs) : graphicStepMs;
      if (elapsed >= stepDuration) {
        const nextIdx = st.summaryState.currentIndex + 1;
        if (nextIdx < st.summaryState.orderedSeats.length) {
          st.summaryState.currentIndex = nextIdx;
          st.summaryState.lastAdvanceAt = now;
          st.summaryState.seatEnteredAt = now;
          const nextSeat = st.summaryState.orderedSeats[nextIdx];
          st.studioCamera = summaryCameraForState(st.summaryState, nextSeat);
          this.touch(now);
          return true;
        } else {
          st.summaryState.active = false;
          st.studioCameraManual = false;
          st.studioCamera = 10;
          // USER REQUIREMENT: Không ngắt bài nhạc tổng kết 6_NhacKhac/summary sớm, để nhạc phát trọn vẹn cho tới khi Host can thiệp hoặc chuyển vòng
          this.touch(now);
          return true;
        }
      }
    }

    let changed = false;
    const expired = (t: TimerState | null | undefined) =>
      !!t && timerRunning(t) && timerRemaining(t, now) <= 0;
    const fin = (t: TimerState) => {
      finishTimer(t);
      t.finishedAt = now;
      changed = true;
    };

    if (st.kdIntroTimer && expired(st.kdIntroTimer)) {
      st.kdIntroTimer = null;
      changed = true;
      if (st.khoiDong) {
        // Hết 3.5s của âm ready: phát âm thanh open_question ĐỒNG THỜI đồ hoạ hạ 1/3 bung mở.
        // Vẫn ở Câu 0/6 (qIdx = -1), ruột câu hỏi trống (questionRevealed = false, current = null).
        this.cue("1_KhoiDong/open_question");
      }
    }

    if (st.vdPackageTimer && expired(st.vdPackageTimer)) {
      st.vdPackageTimer = null;
      changed = true;
    }

    if (st.khoiDong) {
      const kd = st.khoiDong;
      if (kd.buzzedSeat != null && kd.buzzHoldUntil && now >= kd.buzzHoldUntil) {
        kd.buzzHoldUntil = undefined;
        // Khởi Động keeps 2D broadcast graphics ON when cutting to personal camera (unlike Về Đích)
        changed = true;
      }
      if (kd.buzzUnlockAt && now >= kd.buzzUnlockAt) {
        if (!kd.buzzOpen && kd.phase === "question" && kd.buzzedSeat == null) {
          kd.buzzOpen = true;
          changed = true;
        }
        kd.buzzUnlockAt = undefined;
        changed = true;
      }
      if (kd.globalTimer && expired(kd.globalTimer)) {
        fin(kd.globalTimer);
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.currentBgmTrack = undefined;
        // Giữ nguyên câu hỏi hiện tại và trạng thái gần nhất; KHÔNG phát stop cue làm ngắt tiếng gong/chuông hết giờ.
        // Âm thanh đếm giờ 60s/30s/90s sẽ tự phát trọn vẹn đến tiếng chuông kết thúc tự nhiên.
      }
      if (expired(kd.timer)) {
        fin(kd.timer);
        kd.buzzOpen = false;
      }
    }
    if (st.vcnv && expired(st.vcnv.timer)) fin(st.vcnv.timer);
    if (st.tangToc && expired(st.tangToc.timer)) fin(st.tangToc.timer);
    if (st.veDich) {
      const vd = st.veDich;
      if (vd.pendingScoreCommits && vd.pendingScoreCommits.length > 0) {
        const remaining: typeof vd.pendingScoreCommits = [];
        for (const item of vd.pendingScoreCommits) {
          if (now >= item.commitAt) {
            this.addScore(item.seatId, item.delta);
            changed = true;
          } else {
            remaining.push(item);
          }
        }
        vd.pendingScoreCommits = remaining.length > 0 ? remaining : undefined;
      }
      if (expired(vd.timer)) fin(vd.timer);
      if (vd.steal) {
        if (
          vd.phase === "stealing" &&
          vd.steal.buzzedSeat != null &&
          vd.steal.buzzHoldUntil &&
          now >= vd.steal.buzzHoldUntil
        ) {
          vd.steal.buzzHoldUntil = undefined;
          this.setGraphicsOnAir(false, "auto");
          changed = true;
        }
        if (expired(vd.steal.timer)) {
          fin(vd.steal.timer);
          vd.steal.open = false;
          if (vd.steal.buzzedSeat == null) {
            vd.phase = "result";
            vd.lastVerdict = "noSteal";
            vd.hopeStarActive = false;
          }
        }
      }
    }
    if (st.cauHoiPhu) {
      if (
        st.cauHoiPhu.buzzedSeat != null &&
        st.cauHoiPhu.buzzHoldUntil &&
        now >= st.cauHoiPhu.buzzHoldUntil
      ) {
        st.cauHoiPhu.buzzHoldUntil = undefined;
        this.setGraphicsOnAir(false, "auto");
        changed = true;
      }
      if (expired(st.cauHoiPhu.timer)) {
        fin(st.cauHoiPhu.timer);
        st.cauHoiPhu.buzzOpen = false;
      }
    }
    if (changed) this.touch(now);
    return changed;
  }

  touch(now: number) {
    this.state.version += 1;
    this.state.now = now;
  }

  // ── game flow ──
  private topTie(): number[] {
    const seats = this.activeSeatIds.map((i) => this.state.seats[i]);
    if (seats.length < 2) return [];
    const max = Math.max(...seats.map((s) => s.score));
    const top = seats.filter((s) => s.score === max).map((s) => s.id);
    return top.length >= 2 ? top : [];
  }

  /**
   * Unified Broadcast Graphics Master Bus (DSK) controller.
   * Synchronizes graphicsOnAir, graphicsSource, legacy manualHideOverlay, and tangToc.hideOverlay
   * so Host Console master switch always reflects exact live ON/OFF state (auto or manual).
   */
  private setGraphicsOnAir(onAir: boolean, source: "auto" | "manual"): void {
    const st = this.state;
    st.graphicsOnAir = onAir;
    st.graphicsSource = source;
    st.manualHideOverlay = !onAir;
    if (st.tangToc) st.tangToc.hideOverlay = !onAir;
  }

  private beginRound(round: RoundId, now: number, forced = false): ActionResult {
    const st = this.state;
    const qs = this.config.questionSet;
    const active = this.activeSeatIds;
    if (active.length === 0) return fail("Chưa có thí sinh nào trong phòng");
    // Clear intro/summary animations and release any manual camera override when any round begins
    st.introTimer = null;
    st.introStandby = false;
    st.entranceCompleted = true;
    if (st.entranceState) st.entranceState.active = false;
    if (st.summaryState) st.summaryState.active = false;
    if (st.awardsState) st.awardsState.active = false;
    st.pendingCnvWin = null;
    st.showStageGraphics = false;
    st.studioCameraManual = false;
    st.studioCamera = undefined;
    st.currentRound = round;
    const planIdx = st.roundsPlan.indexOf(round);
    if (planIdx >= 0) {
      st.roundIdx = planIdx;
    }
    st.roundStatus[round] = "active";
    // Automatic broadcast graphics bus cue on round start:
    // VCNV starts in pure 3D studio until Host clicks "Mở Các Hàng Ngang"; Về Đích starts in pure 3D studio until package selection
    if (round === "vcnv" || round === "veDich") {
      this.setGraphicsOnAir(false, "auto");
    } else {
      this.setGraphicsOnAir(true, "auto");
    }
    if (round !== "cauHoiPhu") {
      st.banner = ROUND_LABELS[round];
      st.bannerSeq = (st.bannerSeq ?? 0) + 1;
      st.bannerStartedAt = now;
      st.roundIntroDoneAt = null;
      this.cue("6_NhacKhac/section_intro");
    } else {
      st.banner = null;
      st.bannerStartedAt = null;
      st.roundIntroDoneAt = now;
    }

    switch (round) {
      case "khoiDong": {
        let rawSegs = this.ruleset.khoiDong.segments(active.length);
        if (this.ruleset.id === "O22") {
          rawSegs = turnsO22(st.o22Quarter ?? 1);
        }
        const segs: KdSegmentDef[] = rawSegs.map((seg) =>
          seg.kind === "solo" ? { ...seg, seat: active[seg.seat as number], label: seg.label } : seg
        );
        const useBalanced = this.config.balancedRandom !== false && qs.balancedRandom !== false;
        const maxSoloQuestions = Math.max(12, ...segs.filter((s) => s.kind === "solo").map((s) => Math.min(s.questions, 24)));
        const balanced = useBalanced
          ? buildBalancedKhoiDongQueues(qs.khoiDong, active, maxSoloQuestions)
          : undefined;
        const dummyKd: KhoiDongState = {
          segments: segs,
          segIdx: 0,
          qIdx: -1,
          phase: "intro",
          timer: mkTimer(segs[0].perQuestionMs),
          globalTimer: segs[0].globalMs ? mkTimer(segs[0].globalMs) : null,
          buzzedSeat: null,
          buzzOpen: false,
          lockedSeats: [],
          nextLockedSeats: [],
          poolCursor: 0,
          seatQueues: balanced?.seatQueues,
          sharedQueue: balanced?.sharedQueue,
          current: null,
          lastVerdict: null,
          showSubject: false,
        };
        const preQ = segs[0] && !segs[0].globalMs ? this.kdPoolQuestion(dummyKd, segs[0]) : null;
        st.khoiDong = {
          ...dummyKd,
          current: preQ
            ? {
                q: preQ.q,
                a: preQ.a,
                subject: preQ.subject,
                explanation: preQ.explanation,
                hint: preQ.hint,
                kdZone: preQ.kdZone,
                vdZone: preQ.vdZone,
                media: preQ.media,
                mediaType: preQ.mediaType,
              }
            : null,
        };
        break;
      }
      case "vcnv": {
        const vPool = qs.vcnvSets && qs.vcnvSets.length > 0 ? qs.vcnvSets : [qs.vcnv];
        const v =
          vPool.find(
            (setItem) =>
              !setItem.used &&
              !(setItem.rows.length > 0 && setItem.rows.every((r) => Boolean(r.used)))
          ) ??
          vPool[0] ??
          qs.vcnv;
        const rows = Array.from({ length: 4 }, (_, i) => {
          const ans = v.rows[i]?.answer ?? "";
          return {
            hint: v.rows[i]?.hint ?? "",
            answer: ans,
            explanation: v.rows[i]?.explanation,
            letterCount: v.rows[i]?.letterCount || cleanVcnvWord(ans).length,
            media: v.rows[i]?.media,
            mediaType: v.rows[i]?.mediaType,
            opened: false,
            wrong: false,
          };
        });
        st.vcnv = {
          rows,
          keyword: v.answer,
          keywordLength: cleanVcnvWord(v.answer || "").length,
          mysteryImage: v.mysteryImage,
          pieceDescriptions: v.pieceDescriptions,
          centerQuestion: v.centerQuestion,
          centerOpened: false,
          centerWrong: false,
          questionRevealedRows: rows.map(() => false),
          centerQuestionRevealed: false,
          currentRow: -1,
          phase: "grid",
          timer: mkTimer(this.ruleset.vcnv.rowTimerMs),
          answers: {},
          answersRevealed: false,
          bells: [],
          eliminatedSeats: [],
          openedCount: 0,
          piecesRevealed: [false, false, false, false, false],
          solvedBy: null,
          rowResults: {},
          gridRevealed: false,
          gridRevealCount: 0,
          selectorSeat: active[0] ?? 0,
          selectorTurnCount: 1,
          rowGradeSeq: 0,
        };
        break;
      }
      case "tangToc": {
        st.tangToc = {
          qIdx: -1,
          phase: "idle",
          timer: mkTimer(this.ruleset.tangToc.timers[0]),
          submissions: {},
          ranking: [],
          questions: resolveTangTocDeckForRuleset(qs, st.rulesetId),
          backupQuestions:
            qs.tangTocBackup && qs.tangTocBackup.length > 0
              ? qs.tangTocBackup.map((q, i) => ({ ...q, duration: Math.round((this.ruleset.tangToc.timers[i] ?? 30000) / 1000) }))
              : qs.tangToc.slice(4, 8),
        };
        break;
      }
      case "veDich": {
        const initialOrder = [...active];
        if (this.ruleset.veDich.turnOrderMode === "highest_unplayed" && initialOrder.length > 1) {
          initialOrder.sort((a, b) => (this.seat(b)?.score ?? 0) - (this.seat(a)?.score ?? 0) || a - b);
        }
        st.veDich = {
          order: initialOrder,
          turnIdx: 0,
          playedSeats: [],
          phase: "idle",
          onStage: false,
          packages: {},
          qIdx: -1,
          current: null,
          timer: mkTimer(15000),
          steal: null,
          hopeStarUsed: [],
          hopeStarActive: false,
          deductedOnSteal: false,
          pointers: {},
          usedKeys: [],
          lastVerdict: null,
        };
        break;
      }
      case "cauHoiPhu": {
        const isStandalone = !!this.config.standaloneChp || (st.roundsPlan.length === 1 && st.roundsPlan[0] === "cauHoiPhu");
        const tie = this.topTie();
        const tied = isStandalone ? [...active] : (tie.length >= 2 ? tie : forced ? [...active] : []);
        if (tied.length < 2 && !forced && !isStandalone) return fail("Không có thí sinh đồng hạng");
        const chpGuard = this.duplicateGuard();
        const chpSeen = new Set<string>();
        const chpAll = (qs.cauHoiPhu ?? []).filter((q) => {
          if (!q?.q) return false;
          const k = this.normQ(q.q);
          if (chpSeen.has(k)) return false; // trùng nội bộ ngân hàng CHP
          chpSeen.add(k);
          return true;
        });
        // Mức ưu tiên: (1) chưa mở & đáp án chưa lặp & chưa bị vòng khác chiếm → (2) chưa mở & chưa bị chiếm
        // → (3) chưa mở → (4) buộc dùng lại (chỉ khi ngân hàng cạn)
        const tierOf = (q: QA): number => {
          const k = this.normQ(q.q);
          const opened = chpGuard.openedQ.has(k);
          if (opened) return 4;
          const ansDup = Boolean(q.a && chpGuard.openedA.has(this.normQ(q.a)));
          const reserved = chpGuard.reservedQ.has(k);
          if (!ansDup && !reserved) return 1;
          if (!reserved) return 2;
          return 3;
        };
        const chpQuestions = [...chpAll]
          .sort((x, y) => tierOf(x) - tierOf(y) || Number(Boolean(x.used)) - Number(Boolean(y.used)))
          .map((q) => tagQAWithAI(q, false));
        st.cauHoiPhu = {
          tied,
          seatsConfirmed: !isStandalone && !forced && tie.length >= 2,
          seatsConfirmedAt: !isStandalone && !forced && tie.length >= 2 ? now : undefined,
          qIdx: -1,
          phase: "idle",
          timer: mkTimer(this.ruleset.cauHoiPhu.timerMs),
          buzzOpen: false,
          buzzedSeat: null,
          buzzedThisQuestion: [],
          winner: null,
          questions: chpQuestions,
        };
        break;
      }
    }
    this.touch(now);
    return OK;
  }

  private finishRound(now: number) {
    this.flushPendingVeDichScores();
    const st = this.state;
    if (st.currentRound) st.roundStatus[st.currentRound] = "done";
    st.banner = null;
    st.studioCameraManual = false;
    st.studioCamera = undefined;
    if (st.khoiDong) {
      st.khoiDong.started = false;
      st.khoiDong.questionRevealed = false;
      st.khoiDong.current = null;
      st.khoiDong.phase = "segmentDone";
      st.khoiDong.buzzedSeat = null;
      st.khoiDong.buzzOpen = false;
      st.khoiDong.buzzUnlockAt = undefined;
    }
    if (st.vcnv) {
      st.vcnv.bells = [];
    }
    st.pendingCnvWin = null;
    if (st.veDich) {
      st.veDich.steal = null;
    }
    if (st.cauHoiPhu) {
      st.cauHoiPhu.buzzedSeat = null;
      st.cauHoiPhu.buzzOpen = false;
    }
    // Không ghi đè stop cue lên âm thanh kết thúc lượt / finish_turn vừa được phát
    if (!st.cue?.sound?.includes("finish_turn")) {
      this.cue("", "stop");
    }
    this.touch(now);
  }

  /** Advance to the next planned round (CHP is only played on a tie). */
  private nextRound(now: number): ActionResult {
    const st = this.state;
    const curPlanIdx = st.currentRound ? st.roundsPlan.indexOf(st.currentRound) : -1;
    if (st.currentRound && st.roundStatus[st.currentRound] === "active") this.finishRound(now);
    let idx = Math.max(st.roundIdx, curPlanIdx) + 1;
    while (idx < st.roundsPlan.length) {
      const r = st.roundsPlan[idx];
      if (st.roundStatus[r] === "done") {
        idx += 1;
        continue;
      }
      if (r === "cauHoiPhu") {
        const isStandalone = !!this.config.standaloneChp || (st.roundsPlan.length === 1 && st.roundsPlan[0] === "cauHoiPhu");
        if ((isStandalone || this.topTie().length >= 2) && st.roundStatus.cauHoiPhu === "pending") {
          st.roundIdx = idx;
          return this.beginRound(r, now, isStandalone);
        }
        break;
      }
      st.roundIdx = idx;
      return this.beginRound(r, now);
    }
    st.stage = "finished";
    st.currentRound = null;
    st.banner = null;
    this.cue("6_NhacKhac/ending_music");
    this.touch(now);
    return OK;
  }

  // ── host actions ──
  hostAction(action: HostAction, now: number): ActionResult {
    const st = this.state;
    const type = String(action.type || "");
    const shouldSnapshot =
      type !== "system:undo" &&
      !type.startsWith("tts:") &&
      !type.startsWith("audio:") &&
      !type.startsWith("camera:") &&
      !type.startsWith("director:") &&
      !type.startsWith("graphics:") &&
      !type.startsWith("bgm:");
    const prevSnap = shouldSnapshot ? JSON.stringify(st) : null;
    const result = this.dispatch(type, action, now);
    if (result.ok) {
      if (prevSnap) {
        this.undoHistory.push(prevSnap);
        if (this.undoHistory.length > 25) {
          this.undoHistory.shift();
        }
      }
      this.touch(now);
    }
    return result;
  }

  private dispatch(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const num = (k: string) => Number(a[k]);

    // generic
    switch (type) {
      case "system:undo": {
        const snap = this.undoHistory.pop();
        if (!snap) return fail("Không có thao tác nào để hoàn tác");
        try {
          const restored = JSON.parse(snap) as OlympiaState;
          this.state = restored;
          this.logMsg("↩️ Đã hoàn tác thao tác gần nhất");
          return OK;
        } catch {
          return fail("Lỗi khi khôi phục trạng thái hoàn tác");
        }
      }
      case "game:start": {
        if (st.stage !== "lobby") return fail("Trận đã bắt đầu");
        const approvedSeats = this.state.seats.filter(
          (s) => s.name && s.approved !== false && (s.playerKey || this.config.teams)
        );
        if (approvedSeats.length <= 1) {
          return fail("Cần tối thiểu 2 thí sinh tham gia để bắt đầu cuộc thi");
        }
        st.stage = "playing";
        st.entranceCompleted = false;
        st.introStandby = true;
        st.roundIdx = -1;
        if (st.rounds.length === 0) return fail("Chưa chọn vòng thi nào");
        const res = this.nextRound(now);
        if (!res.ok) return res;
        st.banner = null;
        st.bannerSeq = 0;
        st.bannerStartedAt = null;
        st.roundIntroDoneAt = null;
        // Giữ trạng thái intro/chào đầu cho tới khi Host chủ động chọn vòng thi (không tự nhảy sang Khởi Động)
        st.introStandby = true;
        st.introTimer = mkTimer(86400000);
        startTimer(st.introTimer, now);
        st.entranceCompleted = false;
        st.entranceState = null;
        st.lastEntranceStartedAt = null;
        st.showStageGraphics = false;
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        this.cue("6_NhacKhac/contest_intro");
        return OK;
      }
      case "seat:approve": {
        if (st.stage !== "lobby") return fail("Chỉ phê duyệt được ở sảnh chờ");
        const requestId = a.requestId ? String(a.requestId) : undefined;
        const seatId = a.seatId !== undefined ? Number(a.seatId) : undefined;

        if (st.joinRequests && st.joinRequests.length > 0) {
          const reqIdx = st.joinRequests.findIndex(
            (r) => (requestId && r.id === requestId) || (seatId !== undefined && r.seatId === seatId)
          );
          if (reqIdx >= 0) {
            const req = st.joinRequests[reqIdx];
            st.joinRequests.splice(reqIdx, 1);
            const target = st.seats[req.seatId];
            target.name = req.name;
            if (req.school) target.school = req.school;
            target.playerKey = req.id;
            target.approved = true;
            target.connected = true;
            this.logMsg(`Host đã phê duyệt ${req.name} vào Ghế ${req.seatId + 1}`);
            return OK;
          }
        }

        // Direct approval of an existing seat in lobby
        if (seatId !== undefined && seatId >= 0 && seatId < st.seats.length) {
          const s = st.seats[seatId];
          if (s.name) {
            s.approved = true;
            s.connected = true;
            this.logMsg(`Host đã phê duyệt ${s.name} vào Ghế ${seatId + 1}`);
            return OK;
          }
        }
        return fail("Không tìm thấy yêu cầu chờ duyệt");
      }
      case "seat:reject": {
        if (st.stage !== "lobby") return fail("Chỉ thao tác được ở sảnh chờ");
        const requestId = a.requestId ? String(a.requestId) : undefined;
        const seatId = a.seatId !== undefined ? Number(a.seatId) : undefined;

        if (st.joinRequests) {
          const reqIdx = st.joinRequests.findIndex(
            (r) => (requestId && r.id === requestId) || (seatId !== undefined && r.seatId === seatId)
          );
          if (reqIdx >= 0) {
            const req = st.joinRequests[reqIdx];
            st.joinRequests.splice(reqIdx, 1);
            const target = st.seats[req.seatId];
            if (target && target.playerKey === req.id && !target.approved) {
              target.name = "";
              target.school = undefined;
              target.playerKey = null;
              target.connected = false;
              target.approved = false;
            }
            this.logMsg(`Host đã từ chối yêu cầu của ${req.name}`);
            return OK;
          }
        }

        if (seatId !== undefined && seatId >= 0 && seatId < st.seats.length) {
          this.kickSeat(seatId);
          return OK;
        }
        return fail("Không tìm thấy yêu cầu để từ chối");
      }
      case "seat:swap": {
        if (st.stage !== "lobby") return fail("Chỉ có thể đổi vị trí trước khi trận đấu bắt đầu");
        const seatA = Number(a.seatA);
        const seatB = Number(a.seatB);
        if (
          isNaN(seatA) ||
          isNaN(seatB) ||
          seatA < 0 ||
          seatA >= st.seats.length ||
          seatB < 0 ||
          seatB >= st.seats.length
        ) {
          return fail("Vị trí ghế không hợp lệ");
        }
        if (seatA === seatB) return OK;

        const sA = st.seats[seatA];
        const sB = st.seats[seatB];

        const tmp = {
          name: sA.name,
          school: sA.school,
          playerKey: sA.playerKey,
          connected: sA.connected,
          score: sA.score,
          approved: sA.approved,
        };

        sA.name = sB.name;
        sA.school = sB.school;
        sA.playerKey = sB.playerKey;
        sA.connected = sB.connected;
        sA.score = sB.score;
        sA.approved = sB.approved;

        sB.name = tmp.name;
        sB.school = tmp.school;
        sB.playerKey = tmp.playerKey;
        sB.connected = tmp.connected;
        sB.score = tmp.score;
        sB.approved = tmp.approved;

        // Update joinRequests if any
        if (st.joinRequests) {
          for (const req of st.joinRequests) {
            if (req.seatId === seatA) req.seatId = seatB;
            else if (req.seatId === seatB) req.seatId = seatA;
          }
        }

        this.logMsg(`Host đã hoán đổi vị trí giữa Ghế ${seatA + 1} và Ghế ${seatB + 1}`);
        return OK;
      }
      case "seat:clear": {
        if (st.stage !== "lobby") return fail("Chỉ thao tác được ở sảnh chờ");
        const seatId = Number(a.seatId);
        if (isNaN(seatId) || seatId < 0 || seatId >= st.seats.length) {
          return fail("Ghế không hợp lệ");
        }
        this.kickSeat(seatId);
        return OK;
      }
      case "intro:skip": {
        st.introTimer = null;
        st.introStandby = false;
        st.entranceCompleted = true;
        if (st.entranceState) st.entranceState.active = false;
        if (st.currentRound && st.currentRound !== "cauHoiPhu") {
          st.banner = ROUND_LABELS[st.currentRound];
          st.bannerSeq = (st.bannerSeq ?? 0) + 1;
          st.bannerStartedAt = now;
          st.roundIntroDoneAt = null;
          this.cue("6_NhacKhac/section_intro");
        } else {
          st.banner = null;
          st.bannerStartedAt = null;
          st.roundIntroDoneAt = now;
        }
        return OK;
      }
      case "round:next":
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        if (st.stage !== "playing") return fail("Trận chưa bắt đầu");
        return this.nextRound(now);
      case "round:finish":
        if (!st.currentRound) return fail("Chưa có vòng thi");
        this.finishRound(now);
        return OK;
      case "round:force": {
        const r = a.round as RoundId;
        if (!ROUND_ORDER.includes(r)) return fail("Vòng không hợp lệ");
        if (st.stage === "lobby") st.stage = "playing";
        if (st.stage === "finished") st.stage = "playing";
        st.introTimer = null;
        st.introStandby = false;
        st.entranceCompleted = true;
        st.lastEntranceStartedAt = null;
        if (st.currentRound && st.roundStatus[st.currentRound] === "active") this.finishRound(now);
        st.roundStatus[r] = "pending";
        return this.beginRound(r, now, true);
      }
      case "banner:hide": {
        const curRound = st.currentRound;
        const reqSeq = (a as any)?.seq !== undefined && (a as any)?.seq !== null ? Number((a as any).seq) : undefined;
        // If a sequence token is provided, only dismiss if it matches current bannerSeq
        if (reqSeq !== undefined && st.bannerSeq !== undefined && reqSeq !== st.bannerSeq) {
          return OK; // Stale banner:hide, ignore
        }
        // If banner was already dismissed, don't re-trigger start_round sound
        if (!st.banner) {
          return OK;
        }
        // Guard against premature dismissal (e.g. video error or early iframe trigger)
        // Full section_intro.mp3 duration is ~7.66s; reject any banner:hide under 6.5s
        if (st.bannerStartedAt && now - st.bannerStartedAt < 6500) {
          return OK;
        }
        st.banner = null;
        st.bannerStartedAt = null;
        st.roundIntroDoneAt = now;
        st.introTimer = null;
        if (curRound && curRound !== "cauHoiPhu") {
          if (curRound === "khoiDong") {
            this.cue("1_KhoiDong/start_round");
          } else if (curRound === "vcnv") {
            this.cue("2_VuotChuongNgaiVat/start_round");
          } else if (curRound === "tangToc") {
            this.cue("3_TangToc/start_round");
          } else if (curRound === "veDich") {
            this.cue("4_VeDich/start_round");
          }
        }
        return OK;
      }
      case "banner:skip": {
        if (st.banner) {
          const curRound = st.currentRound;
          st.banner = null;
          st.bannerStartedAt = null;
          st.roundIntroDoneAt = now;
          st.introTimer = null;
          if (curRound && curRound !== "cauHoiPhu") {
            if (curRound === "khoiDong") {
              this.cue("1_KhoiDong/start_round");
            } else if (curRound === "vcnv") {
              this.cue("2_VuotChuongNgaiVat/start_round");
            } else if (curRound === "tangToc") {
              this.cue("3_TangToc/start_round");
            } else if (curRound === "veDich") {
              this.cue("4_VeDich/start_round");
            }
          }
        }
        return OK;
      }
      case "display:stageGraphics": {
        // Host toggle: bật/tắt đồ hoạ lục giác trên màn hình Display
        st.showStageGraphics = !!a.on;
        return OK;
      }
      case "studio:toggle": {
        // Host toggle: bật/tắt trường quay 3D Olympia
        st.showStageGraphics = !st.showStageGraphics;
        return OK;
      }
      case "studio:camera": {
        // Host chọn góc camera thủ công trên bàn trộn (tự gắn DSK theo cảnh nếu bật sceneSync)
        const cam = a.cam as number;
        st.studioCamera = cam;
        st.studioCameraManual = true;
        if (st.studioCameraSceneSync !== false) {
          const scenicNoDsk = [1, 2, 4, 9, 11, 12, 13, 14, 18, 19].includes(cam);
          this.setGraphicsOnAir(!scenicNoDsk, "auto");
        }
        return OK;
      }
      case "studio:camera:auto": {
        // Reset về auto-camera
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        if (st.studioCameraSceneSync !== false) {
          this.setGraphicsOnAir(true, "auto");
        }
        return OK;
      }
      case "studio:camera:sceneSync": {
        st.studioCameraSceneSync =
          a.enabled !== undefined ? Boolean(a.enabled) : st.studioCameraSceneSync === false;
        if (st.studioCameraSceneSync && st.studioCameraManual && st.studioCamera != null) {
          const scenicNoDsk = [1, 2, 4, 9, 11, 12, 13, 14, 18, 19].includes(st.studioCamera);
          this.setGraphicsOnAir(!scenicNoDsk, "auto");
        } else if (!st.studioCameraSceneSync) {
          this.setGraphicsOnAir(true, "auto");
        }
        return OK;
      }
      case "studio:camera:ptz": {
        const cam = Number(a.cam);
        const ptz = a.ptz as StudioCameraPTZ;
        if (!isNaN(cam) && ptz) {
          st.studioCameraPtz = {
            ...(st.studioCameraPtz || {}),
            [cam]: {
              yaw: Number(ptz.yaw) || 0,
              pitch: Number(ptz.pitch) || 0,
              zoom: Math.max(0.2, Number(ptz.zoom) || 1.0),
              panX: Number(ptz.panX) || 0,
              panY: Number(ptz.panY) || 0,
            },
          };
        }
        return OK;
      }
      case "studio:camera:reset": {
        if (a.all) {
          delete st.studioCameraPtz;
        } else {
          const cam = Number(a.cam ?? st.studioCamera ?? 1);
          if (st.studioCameraPtz && !isNaN(cam)) {
            const nextPtz = { ...st.studioCameraPtz };
            delete nextPtz[cam];
            st.studioCameraPtz = Object.keys(nextPtz).length > 0 ? nextPtz : undefined;
          }
        }
        return OK;
      }
      case "display:overlayMode": {
        // Chuyển đổi giữa 1/3 DƯỚI (Lower-Third) và TOÀN MÀN (Fullscreen)
        st.overlayMode = (a.mode as "LOWER_THIRD" | "FULLSCREEN") || (st.overlayMode === "FULLSCREEN" ? "LOWER_THIRD" : "FULLSCREEN");
        if (st.summaryState) {
          st.summaryState.isFullscreen = st.overlayMode === "FULLSCREEN";
          if (st.summaryState.active) {
            const curSeat = st.summaryState.orderedSeats[st.summaryState.currentIndex];
            st.studioCamera = summaryCameraForState(st.summaryState, curSeat);
            st.studioCameraManual = false;
          }
        }
        return OK;
      }
      case "display:toggleOverlay": {
        const currentOnAir =
          st.graphicsOnAir !== undefined ? Boolean(st.graphicsOnAir) : !Boolean(st.manualHideOverlay);
        const nextOnAir = a.hidden != null ? !Boolean(a.hidden) : !currentOnAir;
        this.setGraphicsOnAir(nextOnAir, "manual");
        return OK;
      }
      case "media:open": {
        st.manualMediaState = { isOpen: true, isPlaying: true };
        return OK;
      }
      case "media:close": {
        st.manualMediaState = { isOpen: false, isPlaying: false };
        return OK;
      }
      case "media:play": {
        if (!st.manualMediaState) st.manualMediaState = { isOpen: true, isPlaying: true };
        else st.manualMediaState.isPlaying = true;
        return OK;
      }
      case "media:pause": {
        if (st.manualMediaState) st.manualMediaState.isPlaying = false;
        return OK;
      }
      case "rightScreen:setMode": {
        const VALID_RIGHT_SCREEN_MODES = new Set([
          "auto",
          "roundTitle",
          "logo",
          "question",
          "scoreboard",
          "roundGraphics",
          "camera",
        ]);
        const modeRaw = a.mode == null || a.mode === "" ? "auto" : String(a.mode);
        if (!VALID_RIGHT_SCREEN_MODES.has(modeRaw)) {
          return fail("Chế độ màn hình phải không hợp lệ");
        }
        st.rightScreenMode = modeRaw as OlympiaState["rightScreenMode"];
        return OK;
      }
      case "score:set": {
        const id = num("seat");
        const s = this.seat(id);
        if (!s) return fail("Ghế không hợp lệ");
        const newScore = Math.max(0, Number(a.score));
        if (Number.isNaN(newScore)) return fail("Điểm số không hợp lệ");
        const delta = newScore - s.score;
        s.score = newScore;
        this.pushTranscript({
          at: now,
          round: st.currentRound ?? "system",
          roundLabel: st.currentRound ? ROUND_LABELS[st.currentRound] : "Hệ thống",
          segmentLabel: "Nhập điểm trực tiếp",
          entryKind: "score_adjust",
          actorSeat: id,
          actorName: this.seatName(id),
          verdict: "info",
          scoreChanges: { [id]: delta },
          note: `Quản trò nhập điểm ${this.seatName(id)}: ${newScore}`,
        });
        return OK;
      }
      case "system:setKdFinishTurnPan": {
        const p = a.pan as "both" | "left" | "right";
        if (p === "both" || p === "left" || p === "right") {
          this.state.kdFinishTurnPan = p;
        }
        return OK;
      }
      case "system:toggleSubject": {
        const next = !Boolean(this.state.showSubject ?? this.state.khoiDong?.showSubject);
        this.state.showSubject = next;
        if (this.state.khoiDong) {
          this.state.khoiDong.showSubject = next;
        }
        return OK;
      }
      case "system:setShowSubject": {
        const val = Boolean(a.show);
        this.state.showSubject = val;
        if (this.state.khoiDong) {
          this.state.khoiDong.showSubject = val;
        }
        return OK;
      }
      case "system:setKdBgmMode": {
        const mode = a.mode === "manual" ? "manual" : "auto";
        if (this.state.khoiDong) {
          this.state.khoiDong.bgmMode = mode;
        }
        return OK;
      }
      case "audio:set_manual_mode": {
        const enabled = a.enabled != null ? Boolean(a.enabled) : Boolean(a.manual);
        st.manualAudioMode = enabled;
        if (st.manualAudioMode) {
          this.cue("", "stop", undefined, undefined, true);
        }
        return OK;
      }
      case "audio:play": {
        const folder = a.folder || (this.ruleset?.audioSeason ?? "O26");
        const soundId = String(a.id || a.sound || "");
        const pan = (a.channel || a.pan) as ("both" | "left" | "right" | undefined);
        const isBgm = Boolean(a.isBgm);
        const soundPath = soundId.startsWith("O") || soundId.startsWith("/")
          ? soundId
          : `${folder}/${soundId}`;
        this.cue(soundPath, isBgm ? "bgm" : "sound", pan, undefined, true);
        return OK;
      }
      case "audio:stop": {
        this.cue("", "stop", undefined, undefined, true);
        return OK;
      }
      case "score:adjust": {
        const id = num("seat");
        if (!this.seat(id)) return fail("Ghế không hợp lệ");
        const delta = Number(a.delta) || 0;
        this.addScore(id, delta);
        this.pushTranscript({
          at: now,
          round: st.currentRound ?? "system",
          roundLabel: st.currentRound ? ROUND_LABELS[st.currentRound] : "Hệ thống",
          segmentLabel: "Điều chỉnh điểm thủ công",
          entryKind: "score_adjust",
          actorSeat: id,
          actorName: this.seatName(id),
          verdict: "info",
          scoreChanges: { [id]: delta },
          note: `Quản trò điều chỉnh điểm ${this.seatName(id)}: ${delta >= 0 ? "+" : ""}${delta}`,
        });
        return OK;
      }
      case "system:setO22Quarter": {
        const q = Number(a.quarter) as O22Quarter;
        if (q === 1 || q === 2 || q === 3) {
          st.o22Quarter = q;
          if (this.ruleset.id === "O22") {
            const kd = st.khoiDong;
            if (kd && (kd.phase === "intro" || kd.qIdx < 0)) {
              const segs = turnsO22(q);
              kd.segments = segs;
              if (kd.segIdx < segs.length) {
                const curSeg = segs[kd.segIdx];
                kd.timer = mkTimer(curSeg.perQuestionMs);
                kd.globalTimer = curSeg.globalMs ? mkTimer(curSeg.globalMs) : null;
              }
            }
            const vd = st.veDich;
            if (vd && vd.phase === "idle" && !vd.onStage) {
              vd.timer = mkTimer(this.ruleset.veDich.thinkMs["20"] ?? 15000);
            }
          }
          const qLabel = q === 3 ? "Quý 3 – Chung Kết Năm (KĐ 60-60-90s sai -5đ · VĐ 3 câu 20/30đ)" : q === 2 ? "Quý 2 (KĐ 60-60-90s sai mất lượt · VĐ 3 câu 20/30đ)" : "Quý 1 (KĐ 30-60-90s sai mất lượt · VĐ 2 câu 20/40đ)";
          this.logMsg(`Đã chuyển luật Olympia 22 toàn cuộc thi sang ${qLabel}`);
        }
        return OK;
      }
      case "system:setTangTocVideoOnPlayer": {
        st.tangTocVideoOnPlayer = Boolean(a.enabled);
        return OK;
      }
      case "system:setChpLimit": {
        const raw = a.limit;
        const nextLimit: ChpQuestionLimit | null =
          raw === "unlimited" || raw === null || raw === 0 || raw === "0"
            ? "unlimited"
            : Number(raw) === 3
              ? 3
              : null;
        if (!nextLimit) return fail("Giới hạn Câu hỏi phụ không hợp lệ (chỉ hỗ trợ 3 hoặc unlimited)");
        st.chpQuestionLimit = nextLimit;
        if (st.cauHoiPhu && st.cauHoiPhu.phase === "done" && nextLimit === "unlimited" && st.cauHoiPhu.winner == null) {
          st.cauHoiPhu.phase = st.cauHoiPhu.qIdx >= 0 ? "result" : "idle";
        }
        this.logMsg(
          `Cài đặt Câu hỏi phụ: ${nextLimit === "unlimited" ? "Không giới hạn số câu" : "Tối đa 3 câu"}`
        );
        return OK;
      }
      case "system:setRuleset": {
        const rawRs = ((a.ruleset as string) || (a.rulesetId as string) || "") as RulesetId;
        const nextRs = RULESETS[rawRs];
        if (!nextRs) return fail("Mùa thi không hợp lệ: " + rawRs);
        const prevAudioSeason = this.ruleset.audioSeason;
        this.ruleset = nextRs;
        st.rulesetId = nextRs.id;
        if (nextRs.id === "O22" && !st.o22Quarter) {
          st.o22Quarter = 1;
        }
        if (!this.config.chpQuestionLimit) {
          st.chpQuestionLimit = defaultChpQuestionLimitForRuleset(nextRs.id);
        }
        // Re-sync unstarted/idle round config so hot-switching to/from O22 or O13-O21 never keeps mismatched timers/BGM
        if (st.khoiDong && (!st.khoiDong.started || st.khoiDong.qIdx < 0 || st.khoiDong.phase === "intro")) {
          const active = this.activeSeatIds;
          const rawSegs =
            nextRs.id === "O22"
              ? turnsO22(st.o22Quarter ?? 1)
              : nextRs.khoiDong.segments(Math.max(2, active.length));
          const segs: KdSegmentDef[] = rawSegs.map((seg) =>
            seg.kind === "solo" && seg.seat != null
              ? { ...seg, seat: active[seg.seat] ?? seg.seat, label: seg.label }
              : seg
          );
          st.khoiDong.segments = segs;
          st.khoiDong.segIdx = 0;
          st.khoiDong.qIdx = -1;
          st.khoiDong.phase = "intro";
          st.khoiDong.questionRevealed = false;
          st.khoiDong.timer = mkTimer(segs[0]?.perQuestionMs ?? 5000);
          st.khoiDong.globalTimer = segs[0]?.globalMs ? mkTimer(segs[0].globalMs) : null;
          st.khoiDong.buzzedSeat = null;
          st.khoiDong.buzzOpen = false;
          st.khoiDong.buzzUnlockAt = undefined;
          st.khoiDong.noBuzzWrongUnlockAt = undefined;
          st.khoiDong.lockedSeats = [];
          st.khoiDong.nextLockedSeats = [];
          st.khoiDong.currentBgmTrack = undefined;
          st.khoiDong.bgm3UsedInTurn = false;
          if (segs[0] && !segs[0].globalMs) {
            const preQ = this.kdPoolQuestion(st.khoiDong, segs[0]);
            st.khoiDong.current = preQ
              ? {
                  q: preQ.q,
                  a: preQ.a,
                  subject: preQ.subject,
                  explanation: preQ.explanation,
                  hint: preQ.hint,
                  kdZone: preQ.kdZone,
                  vdZone: preQ.vdZone,
                  media: preQ.media,
                  mediaType: preQ.mediaType,
                }
              : null;
          } else {
            st.khoiDong.current = null;
          }
        }
        if (st.vcnv && st.vcnv.phase === "grid" && st.vcnv.currentRow < 0) {
          st.vcnv.timer = mkTimer(nextRs.vcnv.rowTimerMs);
        }
        if (st.tangToc && st.tangToc.phase === "idle") {
          st.tangToc.timer = mkTimer(nextRs.tangToc.timers[0]);
          st.tangToc.questions = resolveTangTocDeckForRuleset(this.config.questionSet, st.rulesetId);
        }
        if (st.veDich && st.veDich.phase === "idle") {
          const active = this.activeSeatIds;
          const nextOrder = [...active];
          if (nextRs.veDich.turnOrderMode === "highest_unplayed" && nextOrder.length > 1) {
            nextOrder.sort((x, y) => (this.seat(y)?.score ?? 0) - (this.seat(x)?.score ?? 0) || x - y);
          }
          st.veDich.order = nextOrder;
          st.veDich.timer = mkTimer(nextRs.veDich.thinkMs["20"] ?? 15000);
        }
        if (prevAudioSeason !== nextRs.audioSeason) {
          if (st.stage === "lobby" && this.config.playIntroOnCreate !== false) {
            this.cue("6_NhacKhac/show_intro", "sound");
          } else if (st.stage === "playing") {
            if (st.introStandby && st.entranceState?.active) {
              this.cue("6_NhacKhac/contestant_intro", "sound");
            } else if (st.introStandby && (!st.khoiDong?.started || st.khoiDong.qIdx < 0)) {
              this.cue("6_NhacKhac/contest_intro");
            } else if (!st.khoiDong?.started || st.khoiDong.qIdx < 0) {
              this.cue("", "stop");
            }
          }
        }
        this.logMsg(`Đã đổi mùa thi sang: ${nextRs.label || nextRs.id}`);
        return OK;
      }
      case "theme:set": {
        const t = a.themeMode as "v3_arrow" | "o26_classic";
        if (t === "v3_arrow" || t === "o26_classic") {
          st.themeMode = t;
          this.logMsg(`Chuyển theme sang: ${t === "v3_arrow" ? "Mũi Tên V3" : "O26 VTV3 Cổ Điển"}`);
        }
        return OK;
      }
      case "bell:toggleTest": {
        st.bellTestMode = !st.bellTestMode;
        st.bellTestLogs = [];
        this.logMsg(st.bellTestMode ? "🔔 Đã BẬT chế độ Test Chuông" : "🔕 Đã TẮT chế độ Test Chuông");
        return OK;
      }
      case "bell:clearTest": {
        st.bellTestLogs = [];
        if (st.khoiDong) st.khoiDong.buzzedSeat = null;
        if (st.vcnv) st.vcnv.bells = [];
        if (st.veDich?.steal) st.veDich.steal.buzzedSeat = null;
        if (st.cauHoiPhu) {
          st.cauHoiPhu.buzzedSeat = null;
          st.cauHoiPhu.buzzedThisQuestion = [];
        }
        return OK;
      }
      case "sandbox:randomBuzz": {
        let eligible: number[] = [];
        if (st.bellTestMode) {
          const logged = new Set((st.bellTestLogs || []).map((b) => b.seat));
          const named = this.activeSeatIds.filter((id) => Boolean(this.seat(id)?.name));
          const unlogged = named.filter((id) => !logged.has(id));
          eligible = unlogged.length > 0 ? unlogged : named;
        } else {
          if (st.stage !== "playing") return fail("Chưa trong trận (hoặc bật Test Chuông)");
          switch (st.currentRound) {
            case "khoiDong": {
              const kd = st.khoiDong;
              if (!kd || kd.phase !== "question") return fail("Chuông chưa mở");
              const curSeg = kd.segments[kd.segIdx];
              if (!curSeg || curSeg.kind === "solo") return fail("Khởi động riêng không có chuông");
              const isGlobalTimeUp = Boolean(
                curSeg.globalMs &&
                  kd.globalTimer &&
                  (kd.globalTimer.remainingMs <= 0 ||
                    (kd.globalTimer.startedAt != null && now - kd.globalTimer.startedAt >= kd.globalTimer.remainingMs))
              );
              if (isGlobalTimeUp) return fail("Đã hết thời gian lượt thi");
              if (kd.buzzedSeat != null) return fail("Đã có người bấm chuông");
              if (kd.buzzUnlockAt && now < kd.buzzUnlockAt) return fail("Chuông chưa mở");
              if (!kd.buzzOpen && !kd.buzzUnlockAt) return fail("Chuông chưa mở");
              eligible = this.activeSeatIds.filter(
                (id) => Boolean(this.seat(id)?.name) && !kd.lockedSeats.includes(id)
              );
              break;
            }
            case "vcnv": {
              const v = st.vcnv;
              if (!v || v.phase === "done") return fail("Không thể bấm chuông");
              eligible = this.activeSeatIds.filter(
                (id) =>
                  Boolean(this.seat(id)?.name) &&
                  !v.eliminatedSeats.includes(id) &&
                  !v.bells.some((b) => b.seat === id)
              );
              break;
            }
            case "veDich": {
              const vd = st.veDich;
              if (!vd || vd.phase !== "stealing" || !vd.steal || !vd.steal.open) {
                return fail("Chưa mở cướp điểm");
              }
              if (vd.steal.buzzedSeat != null) return fail("Đã có người cướp điểm");
              const curOwner = this.vdSeat(vd);
              eligible = this.activeSeatIds.filter(
                (id) => Boolean(this.seat(id)?.name) && id !== curOwner
              );
              break;
            }
            case "cauHoiPhu": {
              const cp = st.cauHoiPhu;
              if (!cp || cp.phase !== "question" || !cp.buzzOpen) return fail("Chuông chưa mở");
              if (cp.buzzedSeat != null) return fail("Đã có người bấm chuông");
              eligible = this.activeSeatIds.filter(
                (id) =>
                  Boolean(this.seat(id)?.name) &&
                  cp.tied.includes(id) &&
                  !cp.buzzedThisQuestion.includes(id)
              );
              break;
            }
            default:
              return fail("Vòng hiện tại không hỗ trợ bấm chuông");
          }
        }
        if (eligible.length === 0) {
          return fail("Không còn thí sinh hợp lệ để bấm chuông");
        }
        const chosenSeat = eligible[Math.floor(Math.random() * eligible.length)];
        const buzzRes = this.playerBuzz(chosenSeat, now);
        if (!buzzRes.ok) return buzzRes;
        const chosenName = this.seatName(chosenSeat);
        this.logMsg(`🎲 Bấm chuông ngẫu nhiên: TS${chosenSeat + 1} (${chosenName})`);
        return { ok: true, seatId: chosenSeat, seatName: chosenName } as ActionResult & {
          seatId: number;
          seatName: string;
        };
      }
      case "seat:kick": {
        const id = num("seat");
        const sName = this.seatName(id);
        this.kickSeat(id);
        if (st.khoiDong && st.khoiDong.buzzedSeat === id) st.khoiDong.buzzedSeat = null;
        if (st.veDich?.steal && st.veDich.steal.buzzedSeat === id) st.veDich.steal.buzzedSeat = null;
        if (st.cauHoiPhu && st.cauHoiPhu.buzzedSeat === id) st.cauHoiPhu.buzzedSeat = null;
        if (st.vcnv?.bells) st.vcnv.bells = st.vcnv.bells.filter((b) => b.seat !== id);
        this.logMsg(`Quản trò đã mời ${sName || `Ghế ${id + 1}`} ra khỏi phòng`);
        return OK;
      }
      case "seat:rename": {
        const s = this.seat(num("seat"));
        if (!s) return fail("Ghế không hợp lệ");
        s.name = String(a.name || "").slice(0, 30);
        if (a.school !== undefined) {
          s.school = String(a.school || "").slice(0, 60);
        }
        return OK;
      }
      case "seat:setSchool": {
        const s = this.seat(num("seat"));
        if (!s) return fail("Ghế không hợp lệ");
        s.school = String(a.school || "").slice(0, 60);
        return OK;
      }
      case "seat:setGender": {
        const s = this.seat(num("seat"));
        if (!s) return fail("Ghế không hợp lệ");
        const g = a.gender === "male" || a.gender === "female" ? a.gender : undefined;
        s.gender = g;
        return OK;
      }
      case "intro:start":
      case "intro:replay": {
        st.introTimer = mkTimer(86400000);
        startTimer(st.introTimer, now);
        st.introStandby = true;
        st.studioCameraManual = false;
        st.entranceState = null;
        st.entranceCompleted = false;
        st.lastEntranceStartedAt = null;
        this.cue("6_NhacKhac/contest_intro");
        this.touch(now);
        return OK;
      }
      case "entrance:start": {
        const ALL_GESTURES: ContestantGestureType[] = [
          "wave_single",
          "fist_pump",
          "hand_on_heart_bow",
          "wave_double",
          "heart_pose",
        ];
        const activeCount = Math.max(1, st.seats.length);
        const shuffled = [...ALL_GESTURES].sort(() => Math.random() - 0.5);
        const seatGestures: ContestantGestureType[] = [];
        for (let i = 0; i < activeCount; i++) {
          seatGestures.push(shuffled[i % shuffled.length]);
        }

        // Giữ trạng thái Intro Standby để không tự ý chuyển sang vòng thi đấu khi chưa có hiệu lệnh của Host
        st.introStandby = true;
        if (!st.introTimer) {
          st.introTimer = mkTimer(86400000);
          startTimer(st.introTimer, now);
        }
        st.studioCamera = 11;
        st.studioCameraManual = false;
        st.lastEntranceStartedAt = now;
        st.entranceState = {
          active: true,
          startedAt: now,
          currentSeatIdx: 0,
          seatStartedAt: now,
          seatGestures,
          seatStartTimes: [now],
        };
        this.cue("6_NhacKhac/contestant_intro", "sound");
        return OK;
      }
      case "entrance:next": {
        if (!st.entranceState || !st.entranceState.active) return OK;
        const activeCount = Math.max(1, st.seats.length);
        const nextIdx = st.entranceState.currentSeatIdx + 1;
        if (nextIdx < activeCount) {
          st.entranceState.currentSeatIdx = nextIdx;
          st.entranceState.seatStartedAt = now;
          if (!st.entranceState.seatStartTimes) {
            st.entranceState.seatStartTimes = [st.entranceState.startedAt];
          }
          st.entranceState.seatStartTimes[nextIdx] = now;
        } else {
          st.entranceState = null;
          st.entranceCompleted = true;
          st.introStandby = true;
          st.studioCamera = 3;
          st.studioCameraManual = false;
          // Natural completion of last seat: keep contestant_intro playing to its natural ending
        }
        return OK;
      }
      case "entrance:skip": {
        st.entranceState = null;
        st.entranceCompleted = true;
        st.lastEntranceStartedAt = null;
        st.introStandby = true;
        st.studioCamera = 3;
        st.studioCameraManual = false;
        this.cue("", "stop");
        return OK;
      }
      case "game:reset": {
        const fresh = new OlympiaGame(st.code, this.config, now).state;
        fresh.seats = st.seats.map((s) => ({ ...s, score: 0 }));
        fresh.name = st.name;
        if (st.ttsSettings) fresh.ttsSettings = { ...st.ttsSettings };
        if (st.customTtsScripts) fresh.customTtsScripts = { ...st.customTtsScripts };
        this.state = fresh;
        return OK;
      }
      case "game:end":
        st.stage = "finished";
        st.currentRound = null;
        st.banner = null;
        st.introTimer = null;
        if (st.entranceState) st.entranceState.active = false;
        st.pendingCnvWin = null;
        this.cue("6_NhacKhac/ending_music");
        return OK;
      case "tts:setEnabled": {
        const enabled = Boolean(a.enabled);
        const baseRate = st.ttsSettings?.baseRate ?? 1.0;
        st.ttsSettings = { enabled, baseRate };
        if (!enabled && st.pendingCnvWin) {
          this.commitPendingCnvWin(now);
        }
        return OK;
      }
      case "tts:setRate": {
        const rawRate = Number(a.baseRate ?? a.rate);
        if (!Number.isFinite(rawRate)) return fail("Tốc độ TTS không hợp lệ");
        const baseRate = Math.max(0.75, Math.min(1.5, +rawRate.toFixed(2)));
        st.ttsSettings = {
          enabled: st.ttsSettings?.enabled ?? true,
          baseRate,
        };
        return OK;
      }
      case "tts:command": {
        const actionName = String(a.action || "") as TtsCommandAction;
        if (!VALID_TTS_ACTIONS.has(actionName)) {
          return fail("Lệnh TTS không hợp lệ");
        }
        const seq = this.nextTtsSeq();
        const role =
          a.role === "khanh_vy" || a.role === "ngoc_huy"
            ? a.role
            : undefined;
        const round =
          typeof a.round === "string" && ROUND_ORDER.includes(a.round as RoundId)
            ? (a.round as RoundId)
            : (st.currentRound ?? undefined);
        st.ttsCommand = {
          seq,
          action: actionName,
          issuedAt: now,
          ...(round ? { round } : {}),
          ...(typeof a.text === "string" ? { text: a.text } : {}),
          ...(role ? { role } : {}),
          ...(a.skipAnimation != null ? { skipAnimation: Boolean(a.skipAnimation) } : {}),
          ...(a.meta && typeof a.meta === "object" ? { meta: a.meta as Record<string, unknown> } : {}),
        };
        return OK;
      }
      case "tts:stop": {
        const seq = this.nextTtsSeq();
        st.ttsCommand = {
          seq,
          action: "stop",
          issuedAt: now,
        };
        if (st.pendingCnvWin) {
          this.commitPendingCnvWin(now);
        }
        return OK;
      }
      case "tts:cnvRevealDone": {
        if (!st.pendingCnvWin) return OK;
        if (a.seq != null && Number(a.seq) !== st.pendingCnvWin.seq) {
          return OK;
        }
        this.commitPendingCnvWin(now);
        return OK;
      }
      case "tts:updateScripts": {
        if (!a.scripts || typeof a.scripts !== "object") {
          return fail("Kịch bản TTS không hợp lệ");
        }
        st.customTtsScripts = a.scripts as any;
        return OK;
      }
      case "tts:resetScripts": {
        st.customTtsScripts = null;
        return OK;
      }
      case "tts:markLobbyGreetingTriggered": {
        st.lobbyGreetingTriggered = true;
        return OK;
      }
      case "audio:stop_bgm":
        this.cue("", "stop");
        return OK;
      case "audio:prize":
        this.cue("6_NhacKhac/prize_award");
        return OK;
      case "audio:summary":
        this.cue("6_NhacKhac/summary");
        return OK;
      case "scoreboard:toggle":
        st.showScoreboard = !st.showScoreboard;
        return OK;
      case "bgm:waiting":
        st.waitingBgm = !st.waitingBgm;
        if (st.waitingBgm) {
          this.cue("1_KhoiDong/ready", "bgm");
        } else {
          this.cue("", "stop");
        }
        return OK;
      case "summary:start": {
        this.setGraphicsOnAir(true, "auto");
        if (!canStartScoreSummary(st)) {
          return fail("Chỉ có thể mở Tổng kết điểm sau khi phần thi hiện tại đã kết thúc hoàn toàn!");
        }
        const sumKey = `${st.currentRound ?? "match"}:${st.roundIdx}`;
        if (!Array.isArray(st.summaryCompletedRounds)) {
          st.summaryCompletedRounds = [];
        }
        if (!st.summaryCompletedRounds.includes(sumKey)) {
          st.summaryCompletedRounds.push(sumKey);
        }
        const isPostMatch = a.isPostMatch != null ? Boolean(a.isPostMatch) : isPostMatchSummaryContext(st);
        const effectiveMode: "graphic" | "cinematic_o27" =
          (a.mode as any) || st.summaryMode || "cinematic_o27";
        st.summaryMode = effectiveMode;
        st.introTimer = null;
        st.showScoreboard = false;
        st.studioCameraManual = false;
        if (st.currentRound === "vcnv" && st.vcnv) {
          st.showStageGraphics = true;
          st.vcnv.answersRevealed = false;
          if (st.vcnv.phase !== "grid") {
            st.vcnv.phase = "grid";
          }
        }
        if (st.awardsState?.active) {
          st.awardsState.active = false;
        }

        if (isPostMatch) {
          const orderedSeats = [...this.activeSeatIds].sort((x, y) => x - y);
          if (orderedSeats.length === 0) return fail("Không có thí sinh");
          const seatRanks = computeFinalSeatRanks(st);
          const nSeats = orderedSeats.length;
          const holdDurationMs = nSeats <= 4 ? 1500 : (nSeats <= 6 ? 1000 : 500);
          const isFullscreen = a.isFullscreen != null ? Boolean(a.isFullscreen) : st.overlayMode === "FULLSCREEN";
          st.overlayMode = isFullscreen ? "FULLSCREEN" : "LOWER_THIRD";
          st.summaryState = {
            active: true,
            round: st.currentRound ?? null,
            isPostMatch: true,
            currentIndex: -1,
            orderedSeats,
            seatRanks,
            focusTarget: "mc",
            isAuto: false,
            isFullscreen,
            mode: effectiveMode,
            holdDurationMs,
            startedAt: now,
            lastAdvanceAt: now,
          };
          st.studioCamera = 3;
          // Tổng kết điểm cuối trận sau Về đích / Câu hỏi phụ KHÔNG phát nhạc nền tổng kết 3 vòng đầu (6_NhacKhac/summary)
          this.cue("", "stop");
          if (st.ttsSettings?.enabled !== false) {
            const seq = this.nextTtsSeq();
            st.ttsCommand = {
              seq,
              action: "score_summary",
              issuedAt: now,
              round: st.currentRound ?? undefined,
              meta: {
                isPostMatch: true,
                focusTarget: "mc",
                orderedSeats,
                seatRanks,
              },
            };
          }
          return OK;
        }

        const isAuto = a.isAuto !== false && a.auto !== false;
        // Sort active seats: score ascending. Tie break: seatId ascending
        const orderedSeats = [...this.activeSeatIds].sort((x, y) => {
          const sx = this.seat(x)?.score ?? 0;
          const sy = this.seat(y)?.score ?? 0;
          if (sx !== sy) return sx - sy;
          return x - y;
        });
        if (orderedSeats.length === 0) return fail("Không có thí sinh");

        // Timing based on seat count for O27:
        // 2, 3, 4 seats: hold 1.5s
        // 5, 6 seats: hold 1.0s
        // 7, 8 seats: hold 0.5s
        const nSeats = orderedSeats.length;
        const holdDurationMs = nSeats <= 4 ? 1500 : (nSeats <= 6 ? 1000 : 500);

        const isFullscreen = a.isFullscreen != null ? Boolean(a.isFullscreen) : st.overlayMode === "FULLSCREEN";
        st.overlayMode = isFullscreen ? "FULLSCREEN" : "LOWER_THIRD";
        st.summaryState = {
          active: true,
          round: st.currentRound ?? null,
          isPostMatch: false,
          currentIndex: 0,
          orderedSeats,
          focusTarget: "contestant",
          isAuto,
          isFullscreen,
          mode: effectiveMode,
          holdDurationMs,
          startedAt: now,
          lastAdvanceAt: now,
          seatEnteredAt: now,
        };
        this.cue("6_NhacKhac/summary", "bgm");
        const firstSeat = orderedSeats[0];
        st.studioCamera = summaryCameraForState(st.summaryState, firstSeat);
        return OK;
      }
      case "summary:focusMc": {
        if (!st.summaryState || !st.summaryState.active) return fail("Chưa bắt đầu tổng kết điểm");
        st.summaryState.currentIndex = -1;
        st.summaryState.focusTarget = "mc";
        st.summaryState.lastAdvanceAt = now;
        st.studioCamera = 3;
        st.studioCameraManual = false;
        return OK;
      }
      case "summary:focusSeat": {
        const sm = st.summaryState;
        if (!sm || !sm.active) return fail("Chưa bắt đầu tổng kết điểm");
        let idx = a.index != null ? Number(a.index) : -1;
        if (a.seatId != null || a.seat != null) {
          const targetSeat = Number(a.seatId ?? a.seat);
          idx = sm.orderedSeats.indexOf(targetSeat);
        }
        if (!Number.isInteger(idx) || idx < 0 || idx >= sm.orderedSeats.length) {
          return fail("Vị trí thí sinh không hợp lệ");
        }
        if (sm.isPostMatch) {
          this.focusPostMatchSeat(sm, idx, now);
        } else {
          sm.currentIndex = idx;
          sm.focusTarget = "contestant";
          sm.lastAdvanceAt = now;
          sm.seatEnteredAt = now;
          const targetSeat = sm.orderedSeats[idx];
          st.studioCamera = summaryCameraForState(sm, targetSeat);
          st.studioCameraManual = false;
        }
        return OK;
      }
      case "summary:setMode": {
        const mode: "graphic" | "cinematic_o27" = a.mode === "graphic" ? "graphic" : "cinematic_o27";
        st.summaryMode = mode;
        if (st.summaryState && st.summaryState.active) {
          st.summaryState.mode = mode;
          st.summaryState.isFullscreen = st.overlayMode === "FULLSCREEN";
          const curSeat = st.summaryState.orderedSeats[st.summaryState.currentIndex];
          st.studioCamera = summaryCameraForState(st.summaryState, curSeat);
          st.studioCameraManual = false;
        }
        return OK;
      }
      case "summary:next": {
        const sm = st.summaryState;
        if (!sm || !sm.active) return fail("Chưa bắt đầu tổng kết điểm");
        if (sm.isPostMatch) {
          const nextIdx = sm.currentIndex + 1;
          if (nextIdx < sm.orderedSeats.length) {
            this.focusPostMatchSeat(sm, nextIdx, now);
          } else {
            sm.active = false;
            st.studioCameraManual = false;
            st.studioCamera = 3;
            this.cue("", "stop");
          }
          return OK;
        }
        const nextIdx = sm.currentIndex + 1;
        if (nextIdx < sm.orderedSeats.length) {
          sm.currentIndex = nextIdx;
          sm.lastAdvanceAt = now;
          sm.seatEnteredAt = now;
          const nextSeat = sm.orderedSeats[nextIdx];
          st.studioCamera = summaryCameraForState(sm, nextSeat);
        } else {
          sm.active = false;
          st.studioCameraManual = false;
          st.studioCamera = 10;
          this.cue("", "stop");
        }
        return OK;
      }
      case "summary:prev": {
        const sm = st.summaryState;
        if (!sm || !sm.active) return fail("Chưa bắt đầu tổng kết điểm");
        if (sm.isPostMatch) {
          const prevIdx = sm.currentIndex - 1;
          if (prevIdx < 0) {
            sm.currentIndex = -1;
            sm.focusTarget = "mc";
            sm.lastAdvanceAt = now;
            st.studioCamera = 3;
            st.studioCameraManual = false;
          } else {
            this.focusPostMatchSeat(sm, prevIdx, now);
          }
          return OK;
        }
        const prevIdx = Math.max(0, sm.currentIndex - 1);
        sm.currentIndex = prevIdx;
        sm.lastAdvanceAt = now;
        sm.seatEnteredAt = now;
        const prevSeat = sm.orderedSeats[prevIdx];
        st.studioCamera = summaryCameraForState(sm, prevSeat);
        return OK;
      }
      case "summary:toggleAuto": {
        if (!st.summaryState || !st.summaryState.active) return fail("Chưa bắt đầu tổng kết điểm");
        if (st.summaryState.isPostMatch) {
          st.summaryState.isAuto = false;
          return OK;
        }
        st.summaryState.isAuto = !st.summaryState.isAuto;
        st.summaryState.lastAdvanceAt = now;
        return OK;
      }
      case "summary:toggleFullscreen": {
        if (!st.summaryState || !st.summaryState.active) return fail("Chưa bắt đầu tổng kết điểm");
        st.summaryState.isFullscreen = !st.summaryState.isFullscreen;
        st.overlayMode = st.summaryState.isFullscreen ? "FULLSCREEN" : "LOWER_THIRD";
        const curSeat = st.summaryState.orderedSeats[st.summaryState.currentIndex];
        st.studioCamera = summaryCameraForState(st.summaryState, curSeat);
        st.studioCameraManual = false;
        return OK;
      }
      case "summary:stop": {
        this.setGraphicsOnAir(false, "auto");
        if (st.summaryState) {
          st.summaryState.active = false;
        }
        st.studioCameraManual = false;
        st.studioCamera = st.summaryState?.isPostMatch ? 3 : 10;
        this.cue("", "stop");
        return OK;
      }
      case "awards:start": {
        this.setGraphicsOnAir(true, "auto");
        if (!isPostMatchSummaryContext(st) && !canStartScoreSummary(st)) {
          return fail("Chỉ có thể mở Trao Giải Thưởng sau khi kết thúc cuộc thi!");
        }
        const active = this.activeSeatIds;
        if (active.length === 0) return fail("Không có thí sinh");
        if (st.summaryState) st.summaryState.active = false;
        if (st.veDich) st.veDich.onStage = false;
        st.introTimer = null;
        st.showScoreboard = false;
        const seatRanks = computeFinalSeatRanks(st);
        const tiers: OlympiaAwardsState["tiers"] = { first: [], second: [], third: [] };
        for (const id of active) {
          const r = seatRanks[id] ?? 4;
          if (r === 1) tiers.first.push(id);
          else if (r === 2) tiers.second.push(id);
          else tiers.third.push(id);
        }
        st.awardsState = {
          active: true,
          startedAt: now,
          revealedTiers: [],
          activeTier: null,
          seatWalkStartedAt: {},
          tiers,
          cameraMode: "mc",
          laurelCrowned: false,
          concluded: false,
        };
        st.studioCamera = 3;
        st.studioCameraManual = false;
        this.cue("6_NhacKhac/prize_award", "bgm");
        return OK;
      }
      case "awards:callTier": {
        const aw = st.awardsState;
        if (!aw || !aw.active) return fail("Chưa bắt đầu lễ Trao Giải Thưởng");
        const tier = String(a.tier || "") as OlympiaAwardTier;
        if (tier !== "third" && tier !== "second" && tier !== "first") {
          return fail("Hạng giải không hợp lệ");
        }
        aw.activeTier = tier;
        if (!aw.revealedTiers.includes(tier)) {
          aw.revealedTiers.push(tier);
        }
        let staggerIdx = 0;
        for (const seatId of aw.tiers[tier]) {
          if (aw.seatWalkStartedAt[seatId] == null) {
            aw.seatWalkStartedAt[seatId] = now + staggerIdx * 1600;
            staggerIdx++;
          }
        }
        if (tier === "first") {
          aw.laurelCrowned = true;
        }
        aw.cameraMode = "auto";
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        if (st.ttsSettings?.enabled !== false) {
          const seq = this.nextTtsSeq();
          st.ttsCommand = {
            seq,
            action: "final_awards",
            issuedAt: now,
            round: st.currentRound ?? undefined,
            meta: {
              tier,
              seatIds: aw.tiers[tier],
              isTieForFirst: tier === "first" && aw.tiers.first.length > 1,
              tiedLeaderIds: aw.tiers.first.length > 1 ? aw.tiers.first : [],
            },
          };
        }
        return OK;
      }
      case "awards:callSeat": {
        const aw = st.awardsState;
        if (!aw || !aw.active) return fail("Chưa bắt đầu lễ Trao Giải Thưởng");
        const seatId = Number(a.seatId);
        if (!this.seat(seatId)) return fail("Thí sinh không hợp lệ");
        const tier: OlympiaAwardTier = aw.tiers.first.includes(seatId)
          ? "first"
          : aw.tiers.second.includes(seatId)
          ? "second"
          : "third";
        aw.activeTier = tier;
        if (!aw.revealedTiers.includes(tier)) {
          aw.revealedTiers.push(tier);
        }
        aw.seatWalkStartedAt[seatId] = now;
        if (tier === "first") {
          aw.laurelCrowned = true;
        }
        aw.cameraMode = "auto";
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        return OK;
      }
      case "awards:setCamera": {
        const aw = st.awardsState;
        if (!aw || !aw.active) return fail("Chưa bắt đầu lễ Trao Giải Thưởng");
        const mode = String(a.mode || a.cameraMode || "");
        if (mode !== "auto" && mode !== "mc" && mode !== "podium_wide" && mode !== "podium_close") {
          return fail("Chế độ camera trao giải không hợp lệ");
        }
        aw.cameraMode = mode;
        if (mode === "mc") {
          // Point at the MCs standing on the Awards stage beside the Victory Podium (CAM 32), not the empty MC desk!
          st.studioCamera = 32;
          st.studioCameraManual = true;
        } else if (mode === "podium_wide") {
          st.studioCamera = 30;
          st.studioCameraManual = true;
        } else if (mode === "podium_close") {
          st.studioCamera = 31;
          st.studioCameraManual = true;
        } else {
          st.studioCamera = undefined;
          st.studioCameraManual = false;
        }
        return OK;
      }
      case "awards:stop": {
        if (st.awardsState) {
          // Match is officially over: keep the Victory Podium & contestants on stage,
          // switch to celebratory wide podium shot and play closing award music.
          st.awardsState.active = true;
          st.awardsState.concluded = true;
          st.awardsState.concludedAt = now;
          st.awardsState.activeTier = null;
          st.awardsState.cameraMode = "podium_wide";
        }
        st.studioCamera = 30;
        st.studioCameraManual = true;
        this.cue("6_NhacKhac/prize_award", "bgm");
        return OK;
      }
    }

    if (type === "kd:start" && st.banner) {
      return fail("Đang phát video giới thiệu phần thi, vui lòng chờ kết thúc hoặc bấm Bỏ qua Intro trước khi bắt đầu!");
    }

    if (st.introTimer) st.introTimer = null;
    if (
      type.startsWith("kd:") ||
      type.startsWith("vcnv:") ||
      type.startsWith("tt:") ||
      type.startsWith("vd:") ||
      type.startsWith("chp:")
    ) {
      if (st.banner) {
        st.banner = null;
        st.bannerStartedAt = null;
        if (!st.roundIntroDoneAt) st.roundIntroDoneAt = now;
      }
      if (st.summaryState?.active) {
        st.summaryState.active = false;
      }
      const isUtilityOnly =
        type === "kd:setBgm" ||
        type === "kd:stopBgm" ||
        type === "kd:blank" ||
        type === "vcnv:toggleLockSeat" ||
        type === "vcnv:unlockAllSeats" ||
        type === "tt:blankSpace" ||
        type === "vd:blank" ||
        type === "chp:blank" ||
        type === "chp:selectSeats";
      if (!isUtilityOnly && type !== "vcnv:blank" && type !== "tt:blank") {
        st.studioCameraManual = false;
        st.studioCamera = undefined;
      }
    }
    if (type.startsWith("kd:")) return this.kdAction(type, a, now);
    if (type.startsWith("vcnv:")) return this.vcnvAction(type, a, now);
    if (type.startsWith("tt:")) return this.ttAction(type, a, now);
    if (type.startsWith("vd:")) return this.vdAction(type, a, now);
    if (type.startsWith("chp:")) return this.chpAction(type, a, now);
    return fail("Hành động không hợp lệ: " + type);
  }

  // ───────────────────────── KHỞI ĐỘNG ─────────────────────────
  private kdPoolQuestion(kd: KhoiDongState, seg: KdSegmentDef): QA | null {
    const set = this.config.questionSet.khoiDong;
    const guard = this.duplicateGuard();
    const isFresh = (c?: QA | null): c is QA => Boolean(c && c.q && !guard.openedQ.has(this.normQ(c.q)));
    const isStrictFresh = (c?: QA | null): c is QA =>
      isFresh(c) && !(c.a && guard.openedA.has(this.normQ(c.a)));

    /** Chọn câu CHƯA MỞ trong danh sách (ưu tiên đáp án chưa lặp). Trả item=null nếu danh sách đã hết câu mới. */
    const pickUnused = (list: QA[], startIdx: number): { item: QA | null; nextIdx: number } => {
      if (list.length === 0) return { item: null, nextIdx: startIdx };
      for (const test of [isStrictFresh, isFresh]) {
        for (let offset = 0; offset < list.length; offset++) {
          const idx = (startIdx + offset) % list.length;
          const cand = list[idx];
          if (test(cand)) return { item: cand, nextIdx: startIdx + offset + 1 };
        }
      }
      return { item: null, nextIdx: startIdx };
    };

    /**
     * Khi hàng đợi riêng/chung đã cạn (ví dụ từ câu 13-14 trở đi): bốc từ TOÀN BỘ ngân hàng Khởi Động,
     * ưu tiên câu chưa mở + chưa bị vòng khác xếp sẵn. Chỉ khi cả ngân hàng đã hết mới buộc phải lặp.
     */
    const drawFromWholeBank = (): QA | null => {
      const all: QA[] = [];
      const seenKeys = new Set<string>();
      const push = (c?: QA | null) => {
        if (!c?.q) return;
        const k = this.normQ(c.q);
        if (seenKeys.has(k)) return;
        seenKeys.add(k);
        all.push(c);
      };
      for (const c of kd.sharedQueue ?? []) push(c);
      for (const list of Object.values(kd.seatQueues ?? {})) for (const c of list) push(c);
      for (const c of set.shared ?? []) push(c);
      for (const list of Object.values(set.solo ?? {})) for (const c of list) push(c);
      if (all.length === 0) return null;

      const notReserved = (c: QA) => !guard.reservedQ.has(this.normQ(c.q));
      const tiers: Array<(c: QA) => boolean> = [
        (c) => isStrictFresh(c) && notReserved(c),
        (c) => isFresh(c) && notReserved(c),
        (c) => isStrictFresh(c),
        (c) => isFresh(c),
      ];
      // Chọn ngẫu nhiên trong tầng tốt nhất để phân bổ đều các lĩnh vực
      for (const tier of tiers) {
        const candidates = all.filter(tier);
        if (candidates.length > 0) {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
      // Ngân hàng đã dùng hết 100%: buộc phải lặp (hiếm) — chọn câu mở sớm nhất
      return all[Math.max(0, kd.poolCursor) % all.length] ?? null;
    };
    const attach = (item: QA | null): QA | null => {
      if (!item) return null;
      const tagged = tagQAWithAI(item, false);
      return {
        ...tagged,
        subject: tagged.subject || KHOI_DONG_SUBJECTS[Math.max(0, kd.qIdx) % KHOI_DONG_SUBJECTS.length],
      };
    };
    if (seg.kind === "solo") {
      const seatId = seg.seat as number;
      if (kd.seatQueues && kd.seatQueues[seatId] && kd.seatQueues[seatId].length > 0) {
        const qList = kd.seatQueues[seatId];
        const { item } = pickUnused(qList, Math.max(0, kd.qIdx));
        return attach(item ?? drawFromWholeBank());
      }
      const order = this.activeSeatIds.indexOf(seatId);
      const pool = set.solo[String(order + 1)] ?? set.shared;
      const { item: poolItem } = pickUnused(pool, Math.max(0, kd.qIdx));
      if (poolItem) return attach(poolItem);
      return attach(drawFromWholeBank());
    }
    if (kd.sharedQueue && kd.sharedQueue.length > 0) {
      const { item, nextIdx } = pickUnused(kd.sharedQueue, kd.poolCursor);
      if (item) {
        kd.poolCursor = nextIdx;
        return attach(item);
      }
      return attach(drawFromWholeBank());
    }
    const flat = [...set.shared, ...Object.values(set.solo).flat()];
    if (flat.length === 0) return null;
    const { item, nextIdx } = pickUnused(flat, kd.poolCursor);
    if (item) {
      kd.poolCursor = nextIdx;
      return attach(item);
    }
    return attach(drawFromWholeBank());
  }

  private kdAction(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const kd = st.khoiDong;
    if (st.currentRound !== "khoiDong" || !kd) return fail("Không ở vòng Khởi Động");
    const seg = kd.segments[kd.segIdx];
    const isSolo = seg.kind === "solo";
    const rs = this.ruleset.khoiDong;

    switch (type) {
      case "kd:returnToStage": {
        if (!kd || !kd.started || kd.phase !== "result") {
          return fail("Chỉ có thể về cam sân khấu khi đang công bố đáp án");
        }
        // Cut camera from MC (CAM 3) back to stage/contestant cam WITHOUT advancing qIdx or changing question
        kd.phase = "question";
        kd.lastVerdict = null;
        kd.buzzedSeat = null;
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        if (seg.globalMs && kd.globalTimer && !timerRunning(kd.globalTimer) && kd.globalTimer.remainingMs > 0) {
          const hadStartedGlobal =
            kd.globalTimer.remainingMs < (seg.globalMs || 60000) && Boolean(kd.currentBgmTrack);
          startTimer(kd.globalTimer, now);
          if (hadStartedGlobal) {
            this.cue("__resume_bgm__", "resume_bgm" as any);
          }
        }
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "kd:next": {
        st.manualMediaState = undefined;
        st.studioCameraManual = false;
        st.studioCamera = undefined;
        if (kd.startCooldownUntil && now < kd.startCooldownUntil) {
          return fail("Vui lòng đợi đồ hoạ mở xong (3.5s)");
        }
        if (st.introTimer) {
          st.introTimer = null;
          st.banner = null;
          this.cue("1_KhoiDong/start_round");
        }
        const isLastSeg = kd.segIdx + 1 >= kd.segments.length;

        // When in segmentDone: advance to next segment / finish round
        if (kd.phase === "segmentDone") {
          this.emitTtsStop(now, "kd:nextSegment", true);
          if (isLastSeg) {
            this.finishRound(now);
            return OK;
          }
          kd.segIdx += 1;
          const ns = kd.segments[kd.segIdx];
          kd.qIdx = -1;
          kd.phase = "intro";
          kd.questionRevealed = false;
          kd.started = false;
          kd.timer = mkTimer(ns.perQuestionMs);
          kd.globalTimer = ns.globalMs ? mkTimer(ns.globalMs) : null;
          kd.buzzedSeat = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.lockedSeats = [];
          kd.nextLockedSeats = [];
          kd.currentBgmTrack = undefined;
          kd.bgm3UsedInTurn = false;
          kd.current = null;
          kd.lastVerdict = null;
          return OK;
        }

        // When time is up (O13-O22) or at the last question (O23-O26), pressing next / Kết thúc lượt
        // finishes the turn, cues finish_turn and sets segmentDone!
        const isTimeUp = Boolean(seg.globalMs && kd.globalTimer && kd.globalTimer.remainingMs <= 0);
        const isLastQ = kd.qIdx >= (seg.questions || 6) - 1;
        if (kd.started && kd.phase !== "intro" && (isTimeUp || isLastQ)) {
          this.emitTtsStop(now, "kd:turnDone", false);
          kd.phase = "segmentDone";
          kd.started = false;
          kd.questionRevealed = false;
          kd.current = null;
          kd.buzzedSeat = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.lastVerdict = null;
          kd.currentBgmTrack = undefined;
          kd.bgm3UsedInTurn = false;
          this.cue("1_KhoiDong/finish_turn", "sound", this.state.kdFinishTurnPan || "both");
          if (isLastSeg) {
            this.finishRound(now);
          }
          return OK;
        }

        // If question is in intro or opened but not revealed yet, pressing "Câu tiếp" reveals question content (từ câu 0 sang câu 1).
        if (kd.phase === "intro" || (kd.phase === "question" && !kd.questionRevealed)) {
          const wasStarted = kd.started;
          kd.phase = "question";
          kd.started = true;
          kd.questionRevealed = true;
          if (kd.qIdx < 0) {
            kd.qIdx = 0;
            const q = this.kdPoolQuestion(kd, seg);
            if (q) {
              q.used = true;
              this.recordOpenedQuestion(q.q);
              kd.current = {
                q: q.q,
                a: q.a,
                subject: q.subject,
                explanation: q.explanation,
                hint: q.hint,
                kdZone: q.kdZone,
                vdZone: q.vdZone,
                media: q.media,
                mediaType: q.mediaType,
              };
            }
          }
          kd.questionRevealedAt = now;
          if (isSolo) {
            kd.buzzOpen = false;
            kd.buzzUnlockAt = undefined;
            kd.noBuzzWrongUnlockAt = undefined;
          } else {
            kd.buzzOpen = false;
            const lockMs = (this.ruleset.id === "O22") ? 2000 : 5000;
            kd.buzzUnlockAt = now + lockMs;
            const wrongLockMs = (this.ruleset.id === "O22") ? 3000 : 5000;
            kd.noBuzzWrongUnlockAt = now + wrongLockMs;
          }
          if (wasStarted && kd.globalTimer) {
            const rId = this.ruleset.id;
            const aSeason = this.ruleset.audioSeason;
            const wasRunningGlobal = timerRunning(kd.globalTimer);
            if (!wasRunningGlobal) {
              const hadStartedGlobal =
                kd.globalTimer.remainingMs < (seg.globalMs || 60000) && Boolean(kd.currentBgmTrack);
              startTimer(kd.globalTimer, now);
              if (hadStartedGlobal) {
                this.cue("__resume_bgm__", "resume_bgm" as any);
              } else if (aSeason === "O13-21" || /^O(1[3-9]|2[0-1])$/.test(rId)) {
                (kd as any).currentBgmTrack = "60s";
                this.cue("1_KhoiDong/60s", "bgm");
              } else if (rId === "O22" || aSeason === "O22") {
                const gMs = seg.globalMs || 60000;
                const track = gMs <= 30000 ? "30s" : gMs <= 60000 ? "60s" : "90s";
                (kd as any).currentBgmTrack = track;
                this.cue(`1_KhoiDong/${track}`, "bgm");
              }
            }
          } else if (!kd.globalTimer) {
            if (kd.bgmMode === "manual") {
              if (!kd.currentBgmTrack) {
                kd.currentBgmTrack = "kd_bgm_1";
                this.cue("1_KhoiDong/kd_bgm_1", "bgm");
              }
            } else {
              kd.currentBgmTrack = "kd_bgm_1";
              this.cue("1_KhoiDong/kd_bgm_1", "bgm");
            }
          }
          return OK;
        }

        kd.qIdx += 1;
        this.emitTtsStop(now, kd.qIdx >= seg.questions ? "kd:turnDone" : "kd:nextQuestion", true);
        if (kd.qIdx >= seg.questions) {
          kd.phase = "segmentDone";
          kd.started = false;
          kd.questionRevealed = false;
          kd.current = null;
          kd.buzzedSeat = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.lastVerdict = null;
          kd.currentBgmTrack = undefined;
          kd.bgm3UsedInTurn = false;
          this.cue("1_KhoiDong/finish_turn", "sound", this.state.kdFinishTurnPan || "both");
          return OK;
        }
        const q = this.kdPoolQuestion(kd, seg);
        if (!q) {
          kd.phase = "segmentDone";
          kd.started = false;
          kd.questionRevealed = false;
          kd.current = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.currentBgmTrack = undefined;
          this.cue("1_KhoiDong/finish_turn", "sound", this.state.kdFinishTurnPan || "both");
          return OK;
        }
        q.used = true;
        this.recordOpenedQuestion(q.q);
        kd.current = {
          q: q.q,
          a: q.a,
          subject: q.subject,
          explanation: q.explanation,
          hint: q.hint,
          kdZone: q.kdZone,
          vdZone: q.vdZone,
          media: q.media,
          mediaType: q.mediaType,
        };
        kd.phase = "question";
        resetTimer(kd.timer, seg.perQuestionMs);
        if (kd.qIdx > 0) {
          kd.questionRevealed = true;
          // Tuyệt đối không tự động đếm 5s khi chuyển câu. Quản trò nhấn Space / Tính giờ mới bắt đầu đếm!
        }
        kd.buzzedSeat = null;
        kd.buzzHoldUntil = undefined;
        this.setGraphicsOnAir(true, "auto");
        kd.lockedSeats = [...kd.nextLockedSeats];
        kd.nextLockedSeats = [];
        kd.lastVerdict = null;

        kd.questionRevealedAt = now;
        if (isSolo) {
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.noBuzzWrongUnlockAt = undefined;
        } else {
          // Shared KĐ: locked 2s for O22, 5s for O23+
          kd.buzzOpen = false;
          const lockMs = (this.ruleset.id === "O22") ? 2000 : 5000;
          kd.buzzUnlockAt = now + lockMs;
          const wrongLockMs = (this.ruleset.id === "O22") ? 3000 : 5000;
          kd.noBuzzWrongUnlockAt = now + wrongLockMs;
        }
        const aSeason = this.ruleset.audioSeason;
        if (!seg.globalMs && aSeason !== "O13-21" && !(this.ruleset.id === "O22" && !isSolo)) {
          if (kd.bgmMode === "manual") {
            // Manual BGM mode: Host manually chooses track 1, 2, or 3. Do not auto-advance.
          } else {
            const totalQ = seg.questions || 6;
            // Quy tắc chuyển nhạc nền chuẩn:
            // kd_bgm_1: từ Câu 1 đến Câu (Math.ceil(totalQ / 2) - 1)
            // kd_bgm_2: từ câu tiếp theo cho tới câu áp chót (totalQ - 1)
            // kd_bgm_3: ở câu cuối cùng (totalQ)
            const halfCeil = Math.ceil(totalQ / 2);
            const bgm1EndQ = Math.max(1, halfCeil - 1); // 1-based question number
            const currentQNum = kd.qIdx + 1; // 1-based question number

            let bgmTrack: "kd_bgm_1" | "kd_bgm_2" | "kd_bgm_3";
            if (currentQNum <= bgm1EndQ) {
              bgmTrack = "kd_bgm_1";
            } else if (currentQNum < totalQ) {
              bgmTrack = "kd_bgm_2";
            } else {
              bgmTrack = "kd_bgm_3";
              kd.bgm3UsedInTurn = true;
            }

            // Chỉ gửi cue mới khi track thực sự thay đổi và đã có track trước đó
            if (kd.currentBgmTrack && bgmTrack !== kd.currentBgmTrack) {
              kd.currentBgmTrack = bgmTrack;
              this.cue("1_KhoiDong/" + bgmTrack, "bgm");
            } else if (!kd.currentBgmTrack) {
              kd.currentBgmTrack = bgmTrack;
              this.cue("1_KhoiDong/" + bgmTrack, "bgm");
            }
          }
        }
        return OK;
      }
      case "kd:timer": {
        if (kd.phase !== "question" && kd.phase !== "intro") return fail("Chưa mở câu hỏi");
        if (seg.globalMs && kd.globalTimer) {
          if (timerRunning(kd.globalTimer)) {
            pauseTimer(kd.globalTimer, now);
            kd.buzzOpen = false;
            this.cue("__pause_bgm__", "pause_bgm" as any);
          } else {
            const hadStartedGlobal =
              kd.globalTimer.remainingMs < (seg.globalMs || 60000) && Boolean(kd.currentBgmTrack);
            startTimer(kd.globalTimer, now);
            kd.buzzOpen = !isSolo;
            if (hadStartedGlobal) {
              this.cue("__resume_bgm__", "resume_bgm" as any);
            } else {
              const rId = this.ruleset.id;
              const aSeason = this.ruleset.audioSeason;
              if (aSeason === "O13-21" || /^O(1[3-9]|2[0-1])$/.test(rId)) {
                (kd as any).currentBgmTrack = "60s";
                this.cue("1_KhoiDong/60s", "bgm");
              } else if (rId === "O22" || aSeason === "O22") {
                const gMs = seg.globalMs || 60000;
                const track = gMs <= 30000 ? "30s" : gMs <= 60000 ? "60s" : "90s";
                (kd as any).currentBgmTrack = track;
                this.cue(`1_KhoiDong/${track}`, "bgm");
              }
            }
          }
          return OK;
        }
        if (timerRunning(kd.timer)) {
          pauseTimer(kd.timer, now);
          kd.buzzOpen = false;
        } else {
          startTimer(kd.timer, now);
          if (!isSolo && kd.buzzedSeat == null) {
            if (kd.buzzUnlockAt && now < kd.buzzUnlockAt) {
              kd.buzzOpen = false;
            } else {
              kd.buzzOpen = true;
            }
          }
          // BGM continues seamlessly without restarting on timer start
        }
        return OK;
      }
      case "kd:start": {
        if (st.banner) {
          return fail("Đang phát video giới thiệu phần thi, vui lòng chờ kết thúc hoặc bấm Bỏ qua Intro trước khi bắt đầu!");
        }
        // Nút Bắt đầu chỉ được nhấn khi bắt đầu lượt mới (chưa bắt đầu hoặc lượt trước đã kết thúc/hết câu).
        // Không cho phép nhấn trong khi đội/thí sinh vẫn đang còn câu hỏi đang thi.
        if (kd.started && kd.phase !== "segmentDone" && kd.phase !== "intro" && kd.qIdx < seg.questions - 1) {
          return fail("Lượt thi đang diễn ra, không thể nhấn Bắt đầu lại!");
        }
        // Auto-hide đồ hoạ sân khấu & bật bộ phát sóng đồ hoạ câu hỏi
        this.setGraphicsOnAir(true, "auto");
        st.introTimer = null;
        st.introStandby = false;
        st.entranceCompleted = true;
        if (st.entranceState) st.entranceState.active = false;
        if (st.showStageGraphics) st.showStageGraphics = false;
        kd.phase = "question";
        kd.started = true;
        kd.buzzedSeat = null;
        kd.questionRevealed = false;
        kd.qIdx = -1;
        kd.current = null;
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        this.setGraphicsOnAir(true, "auto");
        kd.currentBgmTrack = undefined;
        kd.bgm3UsedInTurn = false;

        // t = 0s: Bấm BẮT ĐẦU: Phát âm ready (đồ hoạ chưa hiện).
        // Sau 3.5s (khi kdIntroTimer hết hạn): tick() sẽ phát open_question đồng thời đồ hoạ bung mở.
        st.kdIntroTimer = mkTimer(3500);
        startTimer(st.kdIntroTimer, now);
        kd.startCooldownUntil = now + 3500;

        if (seg.globalMs) {
          kd.globalTimer = mkTimer(seg.globalMs);
        }

        // Nhấn Bắt đầu: phát strictly ONLY "ready", đồ hoạ hạ 1/3 chưa hiện trong 3.5s
        this.cue("1_KhoiDong/ready");
        return OK;
      }
      case "kd:blank": {
        this.cue("6_NhacKhac/blank_space");
        return OK;
      }
      case "kd:cycle_bgm": {
        if (kd.bgm3UsedInTurn) {
          return fail("Đã chọn Nhạc 3 thì không thể kích hoạt lại Nhạc 1 hoặc 2 trong cùng lượt!");
        }
        const order: Array<"kd_bgm_1" | "kd_bgm_2" | "kd_bgm_3"> = ["kd_bgm_1", "kd_bgm_2", "kd_bgm_3"];
        const cur = kd.currentBgmTrack || "kd_bgm_1";
        const nxt = order[(order.indexOf(cur) + 1) % order.length];
        if (nxt === "kd_bgm_3") {
          kd.bgm3UsedInTurn = true;
        }
        kd.currentBgmTrack = nxt;
        this.cue("1_KhoiDong/" + nxt, "bgm");
        return OK;
      }
      case "kd:setBgmMode": {
        kd.bgmMode = a.mode === "manual" ? "manual" : "auto";
        return OK;
      }
      case "kd:selectBgmTrack": {
        const trackNum = Number(a.track);
        if (trackNum !== 1 && trackNum !== 2 && trackNum !== 3) {
          return fail("Track không hợp lệ (phải là 1, 2 hoặc 3)");
        }
        if (kd.bgm3UsedInTurn && (trackNum === 1 || trackNum === 2)) {
          return fail("Đã chọn Nhạc 3 thì không thể kích hoạt lại Nhạc 1 hoặc 2 trong cùng lượt!");
        }
        if (trackNum === 3) {
          kd.bgm3UsedInTurn = true;
        }
        const trackName = `kd_bgm_${trackNum}` as "kd_bgm_1" | "kd_bgm_2" | "kd_bgm_3";
        kd.currentBgmTrack = trackName;
        this.cue("1_KhoiDong/" + trackName, "bgm");
        return OK;
      }
      case "kd:selectSegment": {
        const applySegment = (idx: number) => {
          this.emitTtsStop(now, "kd:selectSegment", true);
          kd.segIdx = idx;
          kd.qIdx = -1;
          kd.phase = "intro";
          kd.questionRevealed = false;
          kd.started = false;
          kd.lastVerdict = null;
          const ns = kd.segments[idx];
          kd.timer = mkTimer(ns.perQuestionMs);
          kd.globalTimer = ns.globalMs ? mkTimer(ns.globalMs) : null;
          kd.buzzedSeat = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.lockedSeats = [];
          kd.nextLockedSeats = [];
          kd.currentBgmTrack = undefined;
          kd.bgm3UsedInTurn = false;
          if (!ns.globalMs) {
            const preQ = this.kdPoolQuestion(kd, ns);
            kd.current = preQ
              ? {
                  q: preQ.q,
                  a: preQ.a,
                  subject: preQ.subject,
                  explanation: preQ.explanation,
                  hint: preQ.hint,
                  kdZone: preQ.kdZone,
                  vdZone: preQ.vdZone,
                  media: preQ.media,
                  mediaType: preQ.mediaType,
                }
              : null;
          } else {
            kd.current = null;
          }
        };

        const rawSeg = a.segIdx ?? a.segment;
        if (rawSeg != null) {
          const idx = Number(rawSeg);
          if (idx >= 0 && idx < kd.segments.length) {
            applySegment(idx);
            return OK;
          }
        }
        if (a.seatId != null) {
          const sIdx = kd.segments.findIndex((s) => s.kind === "solo" && s.seat === Number(a.seatId));
          if (sIdx >= 0) {
            applySegment(sIdx);
            return OK;
          }
        }
        if (a.kind === "shared") {
          const sIdx = kd.segments.findIndex((s) => s.kind === "shared" || s.kind === "turn");
          if (sIdx >= 0) {
            applySegment(sIdx);
            return OK;
          }
        }
        return OK;
      }
      case "kd:finishTurn": {
        if (!kd.started && kd.phase === "segmentDone") return OK;
        this.emitTtsStop(now, "kd:finishTurn", true);
        if (kd.globalTimer) {
          finishTimer(kd.globalTimer);
        }
        kd.currentBgmTrack = undefined;
        this.cue("1_KhoiDong/finish_turn", "sound", this.state.kdFinishTurnPan || "both");
        const isLastSeg = kd.segIdx + 1 >= kd.segments.length;
        // Hold segmentDone for 2.0s broadcast camera zoom on contestant
        kd.phase = "segmentDone";
        kd.started = false;
        kd.questionRevealed = false;
        kd.current = null;
        kd.buzzedSeat = null;
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        this.setGraphicsOnAir(true, "auto");
        kd.lockedSeats = [];
        kd.nextLockedSeats = [];
        kd.lastVerdict = null;
        if (isLastSeg) {
          this.finishRound(now);
        }
        return OK;
      }
      case "kd:ready": {
        this.cue("1_KhoiDong/ready");
        return OK;
      }
      case "kd:toggleSubject": {
        const next = !Boolean(kd.showSubject ?? this.state.showSubject);
        kd.showSubject = next;
        this.state.showSubject = next;
        return OK;
      }
      case "kd:setShowSubject": {
        const val = Boolean(a.show);
        kd.showSubject = val;
        this.state.showSubject = val;
        return OK;
      }
      case "kd:correct": {
        if (kd.phase !== "question") return fail("Chưa mở câu hỏi");
        const target = isSolo ? (seg.seat as number) : kd.buzzedSeat;
        if (target == null) return fail("Chưa có thí sinh nào bấm chuông");
        this.addScore(target, rs.correctPoints);
        pauseTimer(kd.timer, now);
        if (isSolo && seg.globalMs && kd.globalTimer && kd.qIdx + 1 >= seg.questions) {
          pauseTimer(kd.globalTimer, now);
        }
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        this.setGraphicsOnAir(true, "auto");
        const buzzers: TranscriptBuzzerItem[] = [];
        if (!isSolo) {
          kd.lockedSeats.forEach((sId, idx) => {
            buzzers.push({ order: idx + 1, seat: sId, name: this.seatName(sId), verdict: "wrong" });
          });
          buzzers.push({ order: buzzers.length + 1, seat: target, name: this.seatName(target), verdict: "correct" });
        }
        this.pushTranscript({
          at: now,
          round: "khoiDong",
          roundLabel: ROUND_LABELS.khoiDong,
          segmentLabel: `${seg.label} • Câu ${kd.qIdx + 1}`,
          entryKind: "question",
          questionText: kd.current?.q,
          correctAnswer: kd.current?.a,
          subject: kd.current?.subject,
          kdZone: kd.current?.kdZone,
          vdZone: kd.current?.vdZone,
          mediaUrl: kd.current?.media,
          actorSeat: target,
          actorName: this.seatName(target),
          selectedPoints: rs.correctPoints,
          buzzerEvents: buzzers.length > 0 ? buzzers : undefined,
          verdict: "correct",
          scoreChanges: { [target]: rs.correctPoints },
        });
        kd.phase = "result";
        kd.lastVerdict = "correct";
        this.cue("1_KhoiDong/correct");
        return OK;
      }
      case "kd:wrong": {
        if (kd.phase !== "question") return fail("Chưa mở câu hỏi");
        if (isSolo) {
          const target = seg.seat as number;
          kd.phase = "result";
          kd.lastVerdict = "wrong";
          pauseTimer(kd.timer, now);
          if (seg.globalMs && kd.globalTimer && kd.qIdx + 1 >= seg.questions) {
            pauseTimer(kd.globalTimer, now);
          }
          this.pushTranscript({
            at: now,
            round: "khoiDong",
            roundLabel: ROUND_LABELS.khoiDong,
            segmentLabel: `${seg.label} • Câu ${kd.qIdx + 1}`,
            entryKind: "question",
            questionText: kd.current?.q,
            correctAnswer: kd.current?.a,
            subject: kd.current?.subject,
            kdZone: kd.current?.kdZone,
            vdZone: kd.current?.vdZone,
            mediaUrl: kd.current?.media,
            actorSeat: target,
            actorName: this.seatName(target),
            selectedPoints: rs.correctPoints,
            verdict: "wrong",
            scoreChanges: { [target]: 0 },
          });
          this.cue("1_KhoiDong/wrong");
          this.setGraphicsOnAir(true, "auto");
          return OK;
        }
        const who = kd.buzzedSeat;
        if (who == null) {
          if (!isSolo && kd.noBuzzWrongUnlockAt && now < kd.noBuzzWrongUnlockAt) {
            const sec = this.ruleset.id === "O22" ? 3 : 5;
            return fail(`Không thể chấm sai khi chưa ai bấm chuông trong ${sec}s đầu!`);
          }
          pauseTimer(kd.timer, now);
          kd.buzzedSeat = null;
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          kd.buzzHoldUntil = undefined;
          kd.noBuzzWrongUnlockAt = undefined;
          this.setGraphicsOnAir(true, "auto");
          kd.phase = "result";
          kd.lastVerdict = "wrong";
          this.cue("1_KhoiDong/wrong");
          this.pushTranscript({
            at: now,
            round: "khoiDong",
            roundLabel: ROUND_LABELS.khoiDong,
            segmentLabel: `${seg.label} • Câu ${kd.qIdx + 1}`,
            entryKind: "question",
            questionText: kd.current?.q,
            correctAnswer: kd.current?.a,
            subject: kd.current?.subject,
            kdZone: kd.current?.kdZone,
            vdZone: kd.current?.vdZone,
            mediaUrl: kd.current?.media,
            selectedPoints: rs.correctPoints,
            verdict: "wrong",
            scoreChanges: {},
          });
          return OK;
        }
        let penalty = rs.wrongPenalty;
        let lockout = rs.lockoutOnWrong;
        if (this.ruleset.id === "O22") {
          const q = st.o22Quarter ?? 1;
          if (q === 3) {
            penalty = 5;
            lockout = false;
          } else {
            penalty = 0;
            lockout = true;
          }
        }
        if (penalty) this.addScore(who, -penalty);
        if (lockout && !kd.nextLockedSeats.includes(who)) kd.nextLockedSeats.push(who);
        kd.lockedSeats.push(who);
        pauseTimer(kd.timer, now);
        kd.buzzedSeat = null;
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        this.setGraphicsOnAir(true, "auto");
        kd.phase = "result";
        kd.lastVerdict = "wrong";
        const buzzers: TranscriptBuzzerItem[] = kd.lockedSeats.map((sId, idx) => ({
          order: idx + 1,
          seat: sId,
          name: this.seatName(sId),
          verdict: "wrong",
        }));
        const changes: Record<number, number> = {};
        if (penalty) {
          kd.lockedSeats.forEach((sId) => (changes[sId] = -penalty));
        }
        this.pushTranscript({
          at: now,
          round: "khoiDong",
          roundLabel: ROUND_LABELS.khoiDong,
          segmentLabel: `${seg.label} • Câu ${kd.qIdx + 1}`,
          entryKind: "question",
          questionText: kd.current?.q,
          correctAnswer: kd.current?.a,
          subject: kd.current?.subject,
          kdZone: kd.current?.kdZone,
          vdZone: kd.current?.vdZone,
          mediaUrl: kd.current?.media,
          actorSeat: who,
          actorName: this.seatName(who),
          selectedPoints: rs.correctPoints,
          buzzerEvents: buzzers,
          verdict: "wrong",
          scoreChanges: changes,
        });
        this.cue("1_KhoiDong/wrong");
        return OK;
      }
      case "kd:skip": {
        if (kd.phase !== "question") return fail("Chưa mở câu hỏi");
        this.emitTtsStop(now, "kd:skip", true);
        pauseTimer(kd.timer, now);
        kd.buzzOpen = false;
        kd.buzzUnlockAt = undefined;
        kd.buzzHoldUntil = undefined;
        kd.noBuzzWrongUnlockAt = undefined;
        this.setGraphicsOnAir(true, "auto");
        kd.phase = "result";
        kd.lastVerdict = null;
        this.pushTranscript({
          at: now,
          round: "khoiDong",
          roundLabel: ROUND_LABELS.khoiDong,
          segmentLabel: `${seg.label} • Câu ${kd.qIdx + 1}`,
          entryKind: "question",
          questionText: kd.current?.q,
          correctAnswer: kd.current?.a,
          subject: kd.current?.subject,
          kdZone: kd.current?.kdZone,
          vdZone: kd.current?.vdZone,
          mediaUrl: kd.current?.media,
          actorSeat: isSolo ? (seg.seat as number) : undefined,
          actorName: isSolo ? this.seatName(seg.seat as number) : undefined,
          selectedPoints: rs.correctPoints,
          verdict: "skipped",
        });
        return OK;
      }
      case "kd:buzzer": {
        if (isSolo) return fail("Khởi động riêng không có chuông");
        kd.buzzUnlockAt = undefined;
        kd.buzzOpen = !kd.buzzOpen;
        kd.buzzedSeat = null;
        return OK;
      }
    }
    return fail("Hành động Khởi Động không hợp lệ");
  }

  // ───────────────────────── VCNV ─────────────────────────
  private vcnvAction(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const v = st.vcnv;
    if (st.currentRound !== "vcnv" || !v) return fail("Không ở vòng VCNV");
    const rs = this.ruleset;
    const row = v.currentRow;

    switch (type) {
      case "vcnv:showGrid": {
        v.phase = "grid";
        v.gridRevealed = true;
        v.gridRevealCount = (v.gridRevealCount ?? 0) + 1;
        this.setGraphicsOnAir(true, "auto");
        this.rotateVcnvSelectorSeat(v, false);
        this.cue("2_VuotChuongNgaiVat/show_row");
        return OK;
      }
      case "vcnv:setSelectorSeat": {
        const seat = Number(a.seat);
        if (!this.seat(seat)) return fail("Thí sinh không hợp lệ");
        v.selectorSeat = seat;
        return OK;
      }
      case "vcnv:openQuestion": {
        if (row < 0) return fail("Chưa chọn hàng");
        v.gridRevealed = true;
        v.phase = "question";
        if (row >= 0 && row < 4) {
          v.questionRevealedRows = v.questionRevealedRows ?? v.rows.map(() => false);
          v.questionRevealedRows[row] = true;
        } else if (row === 4) {
          v.centerQuestionRevealed = true;
        }
        this.cue("2_VuotChuongNgaiVat/open_question");
        return OK;
      }
      case "vcnv:blank": {
        // Ô trống: phát âm thanh ô trống, không đọc câu hỏi, không đổi phase, không đổi camera sang 3D
        this.cue("6_NhacKhac/blank_space");
        return OK;
      }
      case "vcnv:waitingAnswer": {
        // Nền chờ đáp án (W): hiển thị background bảng đáp án (nền chờ trước khi hiện đáp án), không văng về trường quay 3D
        v.phase = "waitingAnswer";
        v.answersRevealed = false;
        return OK;
      }
      case "vcnv:hideAnswer": {
        v.answersRevealed = false;
        v.phase = "question";
        return OK;
      }
      case "vcnv:revealRowText": {
        const i = a.row != null ? Number(a.row) : row;
        if (!(i >= 0 && i <= 4)) return fail("Chưa chọn hàng");
        if (i === 4) v.centerOpened = true;
        else if (v.rows[i]) v.rows[i].opened = true;
        return OK;
      }
      case "vcnv:selectRow": {
        if (v.phase === "done" || v.solvedBy != null) {
          return fail("Phần thi VCNV đã có người giải được CNV — Hoàn tác nếu muốn tiếp tục");
        }
        const i = Number(a.row);
        if (!(i >= 0 && i <= 4)) return fail("Hàng không hợp lệ");
        v.gridRevealed = true;
        if (a.seat != null && this.seat(Number(a.seat))) {
          v.selectorSeat = Number(a.seat);
        } else {
          this.rotateVcnvSelectorSeat(v, false);
        }
        if (i === 4) {
          const all4RowsSelected =
            v.rows.length >= 4 &&
            v.rows.slice(0, 4).every((r) => r.opened || r.wrong || (r as any).used);
          if (!all4RowsSelected && !a.force) {
            return fail("Cần mở đủ 4 hàng ngang trước khi chọn ô trung tâm");
          }
          if (v.centerOpened && v.currentRow === 4) return fail("Ô trung tâm đã mở");
          if (v.centerOpened && !a.force) return fail("Ô trung tâm đã mở");
          if (!v.centerQuestion) {
            v.centerQuestion = { q: "Câu hỏi gợi ý cuối cùng tại ô trung tâm", a: v.keyword };
          }
          v.currentRow = 4;
          v.centerOpened = true;
          v.phase = "selecting";
          resetTimer(v.timer, rs.vcnv.rowTimerMs);
          v.answers = {};
          v.answersRevealed = false;
          v.revealedCorrectAnswer = false;
          v.centerWrong = false;
          v.revealCount = 0;
          this.cue("2_VuotChuongNgaiVat/choose_row");
          return OK;
        }
        if (v.rows[i].opened) return fail("Hàng này đã mở");
        v.currentRow = i;
        v.phase = "selecting";
        resetTimer(v.timer, rs.vcnv.rowTimerMs);
        v.answers = {};
        v.answersRevealed = false;
        v.revealedCorrectAnswer = false;
        v.revealCount = 0;
        v.rows[i].wrong = false;
        this.cue("2_VuotChuongNgaiVat/choose_row");
        return OK;
      }
      case "vcnv:timer": {
        if (row < 0) return fail("Chưa chọn hàng");
        const wasMidQuestionPaused =
          v.phase === "question" &&
          v.timer &&
          v.timer.startedAt == null &&
          v.timer.remainingMs > 0 &&
          v.timer.remainingMs < rs.vcnv.rowTimerMs;
        v.phase = "question";
        if (row >= 0 && row < 4) {
          v.questionRevealedRows = v.questionRevealedRows ?? v.rows.map(() => false);
          v.questionRevealedRows[row] = true;
        } else if (row === 4) {
          v.centerQuestionRevealed = true;
        }
        if (wasMidQuestionPaused) {
          v.timer.remainingMs = Math.max(3000, v.timer.remainingMs);
        } else {
          v.timer = mkTimer(rs.vcnv.rowTimerMs);
        }
        startTimer(v.timer, now);
        this.cue("2_VuotChuongNgaiVat/15s_tick", "bgm");
        return OK;
      }
      case "vcnv:reveal": {
        if (row < 0) return fail("Chưa chọn hàng");
        if (v.phase === "answers" && v.answersRevealed) return OK;
        pauseTimer(v.timer, now);
        v.answersRevealed = true;
        v.revealedCorrectAnswer = false;
        v.phase = "answers";
        st.studioCameraManual = false;
        v.revealCount = (v.revealCount || 0) + 1;
        if (v.revealCount === 1) {
          this.cue("2_VuotChuongNgaiVat/reveal_answers");
        }
        return OK;
      }
      case "vcnv:revealCorrect": {
        v.revealedCorrectAnswer = true;
        return OK;
      }
      case "vcnv:correct": {
        if (row < 0) return fail("Chưa chọn hàng");
        const curRowDef = row === 4 ? v.centerQuestion : v.rows[row];
        const rawAnswerText = row === 4 ? (v.centerQuestion?.a ?? v.keyword) : (v.rows[row]?.answer ?? "");
        const { primary, validNorms } = getVcnvValidAnswerSet(rawAnswerText, curRowDef?.acceptedAnswers);
        const answerText = primary;
        const qText = row === 4 ? (v.centerQuestion?.q ?? "Câu hỏi số 5 (Ô trung tâm)") : (v.rows[row]?.hint ?? "");
        const given = Array.isArray(a.seatIds)
          ? (a.seatIds as number[]).map(Number)
          : this.activeSeatIds.filter(
              (id) =>
                !v.eliminatedSeats.includes(id) &&
                validNorms.has(normalizeAnswer(v.answers[id]?.text ?? ""))
            );
        const awarded = given.filter((id) => this.seat(id));
        const changes: Record<number, number> = {};
        awarded.forEach((id) => {
          this.addScore(id, rs.vcnv.rowPoints);
          changes[id] = rs.vcnv.rowPoints;
        });
        v.rowResults[row] = awarded;
        // Host bấm "Cộng điểm hàng ngang" = xác nhận hàng đã giải xong:
        // Mở chữ đáp án hàng ngang nhưng KHÔNG mở miếng ghép hình ảnh ngay (chờ Host bấm "Lật mở miếng ghép")
        if (row === 4) {
          v.centerOpened = true;
          v.centerWrong = false;
        } else if (v.rows[row]) {
          if (!v.rows[row].opened) {
            v.rows[row].opened = true;
            v.openedCount += 1;
          }
          v.rows[row].wrong = false;
          v.rows[row].used = true;
        }
        this.recordOpenedQuestion(qText);
        const orderedSeats = [...this.activeSeatIds].sort((x, y) => {
          const ax = v.answers[x];
          const ay = v.answers[y];
          const hasX = Boolean(ax?.text?.trim());
          const hasY = Boolean(ay?.text?.trim());
          if (hasX !== hasY) return hasX ? -1 : 1;
          return (ax?.ms ?? ax?.at ?? 0) - (ay?.ms ?? ay?.at ?? 0) || x - y;
        });
        const subs: TranscriptSubmissionItem[] = orderedSeats.map((sId, idx) => {
          const rec = v.answers[sId];
          const isOk = awarded.includes(sId);
          return {
            rank: idx + 1,
            seat: sId,
            name: this.seatName(sId),
            finalAnswer: rec?.text ?? "",
            finalMs: rec?.ms ?? 0,
            previousAnswer: rec?.previousText,
            previousMs: rec?.previousMs,
            allAttempts: rec?.history ? [...rec.history] : rec?.text ? [{ text: rec.text, ms: rec.ms ?? 0, at: rec.at }] : [],
            isCorrect: isOk,
            pointsAwarded: isOk ? rs.vcnv.rowPoints : 0,
            noAnswer: !rec || !rec.text.trim(),
          };
        });
        this.pushTranscript({
          at: now,
          round: "vcnv",
          roundLabel: ROUND_LABELS.vcnv,
          segmentLabel: row === 4 ? "Câu hỏi số 5 (Ô trung tâm)" : `Hàng ngang số ${row + 1}`,
          entryKind: "question",
          questionText: qText,
          correctAnswer: answerText,
          selectedPoints: rs.vcnv.rowPoints,
          submissions: subs,
          verdict: "correct",
          scoreChanges: changes,
        });
        v.rowGradeSeq = (v.rowGradeSeq ?? 0) + 1;
        v.lastRowGrade = {
          row,
          seq: v.rowGradeSeq,
          correct: awarded.length > 0,
          awardedSeats: [...awarded],
          pointsEach: rs.vcnv.rowPoints,
        };
        if (row < 4) {
          this.rotateVcnvSelectorSeat(v, true);
        }
        v.phase = "grid";
        v.answersRevealed = false;
        pauseTimer(v.timer, now);
        this.cue("2_VuotChuongNgaiVat/correct");
        return OK;
      }
      case "vcnv:wrong": {
        if (row < 0) return fail("Chưa chọn hàng");
        const answerText = row === 4 ? (v.centerQuestion?.a ?? v.keyword) : (v.rows[row]?.answer ?? "");
        const qText = row === 4 ? (v.centerQuestion?.q ?? "Câu hỏi số 5 (Ô trung tâm)") : (v.rows[row]?.hint ?? "");
        if (row === 4) v.centerWrong = true;
        else if (v.rows[row]) {
          v.rows[row].wrong = true;
          v.rows[row].used = true;
        }
        this.recordOpenedQuestion(qText);
        v.rowResults[row] = [];
        v.rowGradeSeq = (v.rowGradeSeq ?? 0) + 1;
        v.lastRowGrade = {
          row,
          seq: v.rowGradeSeq,
          correct: false,
          awardedSeats: [],
          pointsEach: rs.vcnv.rowPoints,
        };
        if (row < 4) {
          this.rotateVcnvSelectorSeat(v, true);
        }
        const orderedSeats = [...this.activeSeatIds].sort((x, y) => {
          const ax = v.answers[x];
          const ay = v.answers[y];
          const hasX = Boolean(ax?.text?.trim());
          const hasY = Boolean(ay?.text?.trim());
          if (hasX !== hasY) return hasX ? -1 : 1;
          return (ax?.ms ?? ax?.at ?? 0) - (ay?.ms ?? ay?.at ?? 0) || x - y;
        });
        const subs: TranscriptSubmissionItem[] = orderedSeats.map((sId, idx) => {
          const rec = v.answers[sId];
          return {
            rank: idx + 1,
            seat: sId,
            name: this.seatName(sId),
            finalAnswer: rec?.text ?? "",
            finalMs: rec?.ms ?? 0,
            previousAnswer: rec?.previousText,
            previousMs: rec?.previousMs,
            allAttempts: rec?.history ? [...rec.history] : rec?.text ? [{ text: rec.text, ms: rec.ms ?? 0, at: rec.at }] : [],
            isCorrect: false,
            pointsAwarded: 0,
            noAnswer: !rec || !rec.text.trim(),
          };
        });
        this.pushTranscript({
          at: now,
          round: "vcnv",
          roundLabel: ROUND_LABELS.vcnv,
          segmentLabel: row === 4 ? "Câu hỏi số 5 (Ô trung tâm)" : `Hàng ngang số ${row + 1}`,
          entryKind: "question",
          questionText: qText,
          correctAnswer: answerText,
          selectedPoints: rs.vcnv.rowPoints,
          submissions: subs,
          verdict: "wrong",
          scoreChanges: {},
        });
        v.phase = "grid";
        v.answersRevealed = false;
        pauseTimer(v.timer, now);
        this.cue("2_VuotChuongNgaiVat/wrong");
        return OK;
      }
      case "vcnv:revealTile": {
        const i = a.row != null ? Number(a.row) : row;
        if (i >= 0 && i <= 4) {
          if (i === 4) {
            v.centerOpened = true;
            v.piecesRevealed[4] = true;
          } else {
            if (!v.rows[i].opened) {
              v.rows[i].opened = true;
              v.openedCount += 1;
            }
            v.piecesRevealed[i] = true;
          }
        }
        v.currentRow = -1;
        v.phase = "grid";
        v.answers = {};
        v.answersRevealed = false;
        this.cue("2_VuotChuongNgaiVat/reveal_puzzle_piece");
        return OK;
      }
      case "vcnv:correctCNV": {
        const seat = a.seat != null ? Number(a.seat) : (v.bells[0]?.seat ?? -1);
        if (!this.seat(seat)) return fail("Chọn thí sinh");
        if (!v.bells.some((b) => b.seat === seat)) {
          return fail("Chỉ được chấm CNV cho thí sinh đang có tín hiệu chuông!");
        }
        if (st.pendingCnvWin) {
          return fail("Đang công bố kết quả CNV, vui lòng chờ giây lát!");
        }
        pauseTimer(v.timer, now);
        const seatName = this.seatName(seat);
        const { revealedRows, centerRevealed } = this.getVcnvMilestoneCount(v);
        const pointsAwarded = cnvPointsFor(rs, revealedRows, centerRevealed);
        this.commitCnvWin(seat, now);
        if (st.ttsSettings?.enabled !== false) {
          const seq = this.nextTtsSeq();
          st.ttsCommand = {
            seq,
            action: "cnv_result",
            issuedAt: now,
            round: "vcnv",
            meta: {
              isCorrect: true,
              seatId: seat,
              seatName,
              keyword: v.keyword,
              pointsAwarded,
            },
          };
        }
        return OK;
      }
      case "vcnv:wrongCNV": {
        const judgeTime = now;
        (v as any).lastJudgedWrongAt = judgeTime;

        const pendingBells = (v.bells || []).filter((b) => !(b as any).judgedWrong);
        if (pendingBells.length === 0) {
          return fail("Không có thí sinh mới đang có tín hiệu chuông chưa chấm!");
        }

        const seat = a.seat != null ? Number(a.seat) : (pendingBells[0]?.seat ?? -1);
        if (!this.seat(seat)) return fail("Chọn thí sinh");
        if (!pendingBells.some((b) => b.seat === seat)) {
          return fail("Thí sinh này không có tín hiệu chuông CNV mới cần chấm!");
        }

        // Chấm sai áp dụng cho TẤT CẢ thí sinh đang có chuông mới: khóa quyền chơi, nhưng GIỮ tín hiệu chuông
        pendingBells.forEach((b) => {
          (b as any).judgedWrong = true;
          (b as any).judgedAt = judgeTime;
          if (!v.eliminatedSeats.includes(b.seat)) v.eliminatedSeats.push(b.seat);
        });
        this.rotateVcnvSelectorSeat(v, false);

        const buzzers: TranscriptBuzzerItem[] = pendingBells.map((b, idx) => ({
          order: idx + 1,
          seat: b.seat,
          name: this.seatName(b.seat),
          verdict: "wrong",
        }));
        if (!buzzers.some((b) => b.seat === seat)) {
          buzzers.push({ order: buzzers.length + 1, seat, name: this.seatName(seat), verdict: "wrong" });
        }
        const allNames = pendingBells.map((b) => this.seatName(b.seat)).join(", ") || this.seatName(seat);

        this.pushTranscript({
          at: now,
          round: "vcnv",
          roundLabel: ROUND_LABELS.vcnv,
          segmentLabel: "Bấm chuông giải Chướng Ngại Vật (Sai)",
          entryKind: "cnv_bell",
          questionText: "Từ khóa Chướng ngại vật",
          correctAnswer: v.keyword,
          actorSeat: seat,
          actorName: this.seatName(seat),
          buzzerEvents: buzzers,
          verdict: "wrong",
          note: `${allNames} trả lời sai CNV (mất quyền chơi VCNV).`,
        });
        if (st.ttsSettings?.enabled !== false) {
          const seq = this.nextTtsSeq();
          const currentQuestionPrompt =
            v.currentRow === 4
              ? v.centerQuestion?.q ?? ""
              : v.currentRow >= 0 && v.currentRow < 4
              ? v.rows[v.currentRow]?.hint ?? ""
              : "";
          st.ttsCommand = {
            seq,
            action: "cnv_result",
            issuedAt: now,
            round: "vcnv",
            meta: {
              isCorrect: false,
              seatId: seat,
              seatName: this.seatName(seat),
              seatIds: pendingBells.map((b) => b.seat),
              seatNames: pendingBells.map((b) => this.seatName(b.seat)),
              rowIdx: v.currentRow,
              vcnvPhase: v.phase,
              rowQuestion: currentQuestionPrompt,
            },
          };
        }
        this.cue("2_VuotChuongNgaiVat/cnv_wrong");
        return OK;
      }
      case "vcnv:toggleLockSeat": {
        const seat = Number(a.seat);
        if (!this.seat(seat)) return fail("Chọn thí sinh");
        if (v.eliminatedSeats.includes(seat)) {
          v.eliminatedSeats = v.eliminatedSeats.filter((id) => id !== seat);
          v.bells = v.bells.filter((b) => b.seat !== seat);
          this.logMsg(`🔓 Đã mở lại quyền chơi VCNV cho ${this.seatName(seat)}`);
        } else {
          v.eliminatedSeats.push(seat);
          this.logMsg(`🔒 Đã khóa quyền chơi VCNV của ${this.seatName(seat)}`);
        }
        this.rotateVcnvSelectorSeat(v, false);
        return OK;
      }
      case "vcnv:unlockAllSeats": {
        v.eliminatedSeats = [];
        v.bells = [];
        this.logMsg("🔓 Đã mở lại quyền chơi VCNV cho tất cả thí sinh");
        return OK;
      }
      case "vcnv:revealAll": {
        st.pendingCnvWin = null;
        v.rows.forEach((r, i) => {
          r.opened = true;
          v.piecesRevealed[i] = true;
        });
        v.centerOpened = true;
        v.piecesRevealed[4] = true;
        v.bells = [];
        v.answersRevealed = false;
        v.phase = "done";
        st.roundStatus.vcnv = "done";
        this.cue("2_VuotChuongNgaiVat/cnv_correct");
        return OK;
      }
      case "vcnv:revealRowsOnly": {
        v.rows.forEach((r) => {
          r.opened = true;
        });
        v.centerOpened = true;
        return OK;
      }
      case "vcnv:revealPiecesOnly": {
        v.piecesRevealed = [true, true, true, true, true];
        return OK;
      }
      case "vcnv:clearBells": {
        // Các tín hiệu không thể tắt khi bạn chưa chốt đúng hay sai
        if (!v.lastJudgedWrongAt && !v.bells?.some((b) => b.judgedWrong) && !a.force) {
          return fail("Chưa thể tắt tín hiệu chuông khi chưa chốt đúng hay sai cho thí sinh!");
        }
        // Khi nhấn tắt tín hiệu thì các tín hiệu chuông này mới chính thức đưa vào v.eliminatedSeats
        const bellsToClear = v.bells || [];
        for (const b of bellsToClear) {
          if (!v.eliminatedSeats.includes(b.seat)) {
            v.eliminatedSeats.push(b.seat);
          }
        }
        v.bells = [];
        this.logMsg("🔕 Đã tắt toàn bộ tín hiệu chuông và chốt loại quyền chơi VCNV cho các thí sinh đã bấm");
        return OK;
      }
      case "vcnv:dismissBell": {
        const seat = Number(a.seat);
        if (!this.seat(seat)) return fail("Chọn thí sinh");
        if (!v.eliminatedSeats.includes(seat)) {
          v.eliminatedSeats.push(seat);
        }
        v.bells = v.bells.filter((b) => b.seat !== seat);
        this.logMsg(`🔕 Đã tắt tín hiệu chuông và loại quyền chơi VCNV của ${this.seatName(seat)}`);
        return OK;
      }
      case "vcnv:end":
        v.phase = "done";
        v.bells = [];
        this.finishRound(now);
        return OK;
    }
    return fail("Hành động VCNV không hợp lệ");
  }

  // ───────────────────────── TĂNG TỐC ─────────────────────────
  private ttAction(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const tt = st.tangToc;
    if (st.currentRound !== "tangToc" || !tt) return fail("Không ở vòng Tăng Tốc");
    const rs = this.ruleset.tangToc;

    switch (type) {
      case "tt:selectQuestion": {
        const idx = Number(a.qIdx);
        if (idx >= 0 && idx < tt.questions.length) {
          tt.qIdx = idx;
          tt.phase = "idle";
          tt.submissions = {};
          tt.ranking = [];
          tt.correctAnswer = undefined;
          tt.timer = mkTimer(rs.timers[Math.min(tt.qIdx, rs.timers.length - 1)]);
          this.cue("", "stop");
          return OK;
        }
        return fail("Câu không hợp lệ");
      }
      case "tt:blank":
      case "tt:toggleWaitingBg": {
        // Nền chờ ĐA (W): Bật/tắt hiển thị nền trống (xanh công nghệ V3 hoặc xám cổ điển) mà KHÔNG làm mất phase hay timer
        tt.showWaitingBg = !tt.showWaitingBg;
        if (tt.showWaitingBg) {
          st.studioCamera = 10;
          st.studioCameraManual = true;
        } else {
          st.studioCameraManual = false;
        }
        return OK;
      }
      case "tt:blankSpace": {
        // Ô trống điền khuyết ở Tăng Tốc: phát âm hiệu 6_NhacKhac/blank_space mà KHÔNG bật nền chờ W
        this.cue("6_NhacKhac/blank_space");
        return OK;
      }
      case "tt:toggleHideOverlay": {
        // Tạm ẩn đồ hoạ câu hỏi/đáp án 2D qua Bộ Phát Sóng Hợp Nhất
        const curOnAir = st.graphicsOnAir !== undefined ? Boolean(st.graphicsOnAir) : !Boolean(tt.hideOverlay);
        this.setGraphicsOnAir(!curOnAir, "manual");
        return OK;
      }
      case "tt:viewQuestion": {
        // Quay lại xem câu hỏi bất kỳ lúc nào mà không làm mất đáp án hay thứ tự đã xếp
        tt.viewMode = "question";
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "tt:revealAndGrade": {
        const res = this.ttAction("tt:reveal", a, now);
        if (!res.ok) return res;
        return this.ttAction("tt:grade", a, now);
      }
      case "tt:next": {
        tt.qIdx += 1;
        if (tt.qIdx >= tt.questions.length) {
          tt.qIdx = -1;
          tt.phase = "idle";
          tt.viewMode = "question";
          tt.correctAnswer = undefined;
          tt.revealedCorrectAnswer = false;
          this.setGraphicsOnAir(false, "auto");
          this.finishRound(now);
          return OK;
        }
        this.setGraphicsOnAir(true, "auto");
        tt.phase = "idle";
        tt.viewMode = "question";
        tt.showAnswerImage = false;
        tt.showWaitingBg = false;
        tt.hideOverlay = false;
        tt.revealCount = 0;
        tt.submissions = {};
        tt.ranking = [];
        tt.correctAnswer = undefined;
        tt.revealedCorrectAnswer = false;
        tt.timer = mkTimer(rs.timers[Math.min(tt.qIdx, rs.timers.length - 1)]);
        this.cue("", "stop");
        return OK;
      }
      case "tt:show": {
        if (tt.qIdx < 0) return fail("Hãy bấm Câu tiếp theo trước");
        // If already in ranking or graded phase, return to question silently without audio/TTS
        if (tt.phase === "ranking" || tt.phase === "graded") {
          tt.viewMode = "question";
          return OK;
        }
        const q = tt.questions[tt.qIdx];
        if (q) {
          q.used = true;
          this.recordOpenedQuestion(q.q || q.answer);
        }
        tt.phase = "question";
        tt.viewMode = "question";
        tt.showAnswerImage = false;
        tt.revealedCorrectAnswer = false;
        tt.showWaitingBg = false;
        tt.hideOverlay = false;
        tt.revealCount = 0;
        this.cue("3_TangToc/show_question");
        return OK;
      }
      case "tt:toggleAnswerImage": {
        tt.showAnswerImage = !tt.showAnswerImage;
        return OK;
      }
      case "tt:viewRanking":
      case "tt:showRanking": {
        if (tt.qIdx < 0) return fail("Chưa có câu hỏi");
        tt.viewMode = "ranking";
        return OK;
      }
      case "tt:swapBackup": {
        if (tt.qIdx < 0 || tt.qIdx >= tt.questions.length) return fail("Chưa chọn câu hỏi để thay thế");
        const backups = tt.backupQuestions || [];
        const backupQ = backups[tt.qIdx] || backups[0];
        if (!backupQ) return fail("Không có câu hỏi dự phòng khả dụng");
        tt.questions[tt.qIdx] = { ...backupQ, used: true };
        tt.isBackupQuestion = true;
        tt.phase = "question";
        tt.submissions = {};
        tt.ranking = [];
        tt.correctAnswer = undefined;
        tt.revealedCorrectAnswer = false;
        tt.timer = mkTimer(rs.timers[Math.min(tt.qIdx, rs.timers.length - 1)]);
        this.cue("3_TangToc/show_question");
        this.logMsg(`Host đã tráo câu hỏi dự phòng thay thế cho câu Tăng tốc ${tt.qIdx + 1}`);
        return OK;
      }
      case "tt:pickVideoPool": {
        const entry = getVideoPoolEntryById(a.videoPoolId as string | undefined);
        if (!entry) return fail("Không tìm thấy video trong Kho Video Tăng Tốc");
        const targetIdx = tt.questions.length > 0 ? Math.min(3, tt.questions.length - 1) : 3;
        const pickedQ = videoPoolEntryToTangTocQuestion(entry, st.rulesetId, targetIdx);
        tt.questions[targetIdx] = { ...pickedQ };
        if (tt.qIdx === targetIdx) {
          tt.submissions = {};
          tt.ranking = [];
          tt.correctAnswer = undefined;
          tt.revealedCorrectAnswer = false;
          tt.showAnswerImage = false;
          tt.timer = mkTimer(rs.timers[Math.min(targetIdx, rs.timers.length - 1)]);
          if (tt.phase !== "idle") {
            tt.phase = "question";
            this.cue("3_TangToc/show_question");
          }
        }
        this.logMsg(`🎬 Đã chọn video "${entry.title}" từ Kho Video cho Câu ${targetIdx + 1} (${pickedQ.duration}s)`);
        return OK;
      }
      case "tt:timer": {
        if (tt.phase !== "question") return fail("Hãy hiện câu hỏi trước");
        if (st.showStageGraphics) st.showStageGraphics = false;
        const totalMs = rs.timers[Math.min(tt.qIdx, rs.timers.length - 1)];
        tt.timer = mkTimer(totalMs);
        startTimer(tt.timer, now);
        const s = Math.round(totalMs / 1000);
        this.cue(`3_TangToc/tick_${s}s`, "bgm");
        return OK;
      }
      case "tt:reveal": {
        if (tt.qIdx < 0) return fail("Chưa có câu hỏi");
        if (tt.phase === "ranking" || tt.phase === "graded") return OK;
        pauseTimer(tt.timer, now);
        st.studioCameraManual = false;
        const q = tt.questions[tt.qIdx];
        tt.ranking = this.activeSeatIds
          .map((id) => {
            const sub = tt.submissions[id];
            const hasAns = Boolean(sub && sub.answer && sub.answer.trim());
            return {
              seat: id,
              answer: sub?.answer ?? "",
              ms: hasAns ? (sub?.ms ?? 0) : 0,
              previousAnswer: sub?.previousAnswer,
              previousMs: sub?.previousMs,
              history: sub?.history ? [...sub.history] : [],
              noAnswer: !hasAns,
            };
          })
          .sort((x, y) => {
            // Unanswered contestants default to 0.00s (ms: 0) and sort to the top by 0.01s display time order
            return tangTocCentiseconds(x.ms) - tangTocCentiseconds(y.ms) || x.seat - y.seat;
          });
        tt.correctAnswer = q?.answer;
        tt.revealedCorrectAnswer = false;
        tt.phase = "ranking";
        tt.viewMode = "ranking";
        tt.showWaitingBg = false;
        tt.hideOverlay = false;
        tt.revealCount = (tt.revealCount || 0) + 1;
        if (tt.revealCount === 1) {
          this.cue("3_TangToc/show_answer");
        }
        return OK;
      }
      case "tt:revealCorrect": {
        tt.revealedCorrectAnswer = true;
        return OK;
      }
      case "tt:grade": {
        if (tt.phase !== "ranking" && tt.phase !== "graded") return fail("Hãy lật đáp án trước");
        if (tt.phase === "graded") return fail("Câu này đã chấm");
        let correct: number[];
        if (Array.isArray(a.correctSeats)) correct = (a.correctSeats as number[]).map(Number);
        else {
          const rawTarget = tt.correctAnswer ?? "";
          const targetCandidates = new Set<string>();
          const addTargetCandidate = (cand: string) => {
            const norm = normalizeAnswer(cand);
            if (!norm) return;
            targetCandidates.add(norm);
            targetCandidates.add(norm.replace(/\s+/g, ""));
            targetCandidates.add(norm.replace(/[-]/g, ""));
          };
          addTargetCandidate(rawTarget);
          // Only split spaced alternates ("A / B", "A | B", "A; B"), NEVER tight ratios/pairs like "A/B" or "3/4"
          rawTarget
            .split(/\s+\/\s+|\s*[|;]\s*/)
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((part) => {
              addTargetCandidate(part);
              const pMatch = part.match(/^(.+?)\s*\(([^()]{2,})\)\s*$/);
              if (pMatch) {
                addTargetCandidate(pMatch[1]);
                addTargetCandidate(pMatch[2]);
              }
            });
          const qAccepted = (tt.questions[tt.qIdx] as { acceptedAnswers?: string[] } | undefined)?.acceptedAnswers;
          if (Array.isArray(qAccepted)) {
            qAccepted.forEach((acc) => addTargetCandidate(String(acc ?? "")));
          }

          correct = tt.ranking
            .filter((r) => {
              if (r.noAnswer) return false;
              const ansNorm = normalizeAnswer(r.answer);
              const ansNoSpace = ansNorm.replace(/\s+/g, "");
              const ansNoHyphen = ansNorm.replace(/[-]/g, "");
              return (
                targetCandidates.has(ansNorm) ||
                targetCandidates.has(ansNoSpace) ||
                targetCandidates.has(ansNoHyphen)
              );
            })
            .map((r) => r.seat);
        }
        const tierTable = tangTocTierPoints(this.activeSeatIds.length);
        const valid = tt.ranking.filter((r) => correct.includes(r.seat) && !r.noAnswer);
        const times = Array.from(new Set(valid.map((r) => tangTocCentiseconds(r.ms)))).sort((a, b) => a - b);
        const scoreChanges: Record<number, number> = {};
        tt.ranking.forEach((r) => {
          if (r.noAnswer) return;
          r.wrong = !correct.includes(r.seat);
          if (!r.wrong) {
            const tier = times.indexOf(tangTocCentiseconds(r.ms));
            const pts = tierTable[tier] ?? 0;
            r.points = pts;
            if (pts) {
              this.addScore(r.seat, pts);
              scoreChanges[r.seat] = pts;
            }
          }
        });
        const q = tt.questions[tt.qIdx];
        const submissions: TranscriptSubmissionItem[] = tt.ranking.map((r, idx) => ({
          rank: r.noAnswer ? 0 : idx + 1,
          seat: r.seat,
          name: this.seatName(r.seat),
          finalAnswer: r.answer,
          finalMs: r.noAnswer ? undefined : r.ms,
          previousAnswer: r.previousAnswer,
          previousMs: r.previousMs,
          allAttempts: r.history ?? [],
          correct: r.noAnswer ? false : !r.wrong,
          pointsAwarded: r.points ?? 0,
          noAnswer: Boolean(r.noAnswer),
        }));
        this.pushTranscript({
          at: now,
          round: "tangToc",
          roundLabel: ROUND_LABELS.tangToc,
          segmentLabel: `Tăng Tốc — Câu ${tt.qIdx + 1}/${tt.questions.length}`,
          questionNumber: tt.qIdx + 1,
          entryKind: "question",
          questionText: q?.q || `Câu hỏi Tăng Tốc số ${tt.qIdx + 1}`,
          correctAnswer: q?.answer ?? tt.correctAnswer ?? "",
          media: q?.media,
          verdict: valid.length > 0 ? "correct" : "wrong",
          submissions,
          scoreChanges,
        });
        tt.phase = "graded";
        if (valid.length > 0) this.cue("3_TangToc/correct");
        else this.cue("3_TangToc/wrong");
        return OK;
      }
      case "tt:end":
        this.finishRound(now);
        return OK;
    }
    return fail("Hành động Tăng Tốc không hợp lệ");
  }

  // ───────────────────────── VỀ ĐÍCH ─────────────────────────
  private flushPendingVeDichScores() {
    const vd = this.state.veDich;
    if (!vd?.pendingScoreCommits?.length) return;
    for (const item of vd.pendingScoreCommits) {
      this.addScore(item.seatId, item.delta);
    }
    vd.pendingScoreCommits = undefined;
  }

  private vdSeat(vd: VeDichState): number {
    return vd.order[vd.turnIdx];
  }

  private allocatePackage(vd: VeDichState, points: number[]) {
    const qs = this.config.questionSet;
    const norm = (s?: string) => normKey(s);
    const useBalanced = this.config.balancedRandom !== false && qs.balancedRandom !== false;
    if (useBalanced) {
      const usedSet = new Set<string>(vd.usedKeys ?? []);

      // Ensure zero duplicates across ALL rounds (Khởi Động, VCNV, Tăng Tốc, and previous Về Đích turns)
      if (this.state.khoiDong) {
        const kd = this.state.khoiDong;
        if (kd.seatQueues) {
          for (const qList of Object.values(kd.seatQueues)) {
            for (const item of qList) {
              if (item?.q) {
                usedSet.add(item.q);
                usedSet.add(norm(item.q));
                if (item.a) usedSet.add(`ans:${norm(item.a)}`);
              }
            }
          }
        }
        if (kd.sharedQueue) {
          for (const item of kd.sharedQueue) {
            if (item?.q) {
              usedSet.add(item.q);
              usedSet.add(norm(item.q));
              if (item.a) usedSet.add(`ans:${norm(item.a)}`);
            }
          }
        }
      }
      if (qs.vcnv) {
        for (const row of qs.vcnv.rows ?? []) {
          if (row.hint) { usedSet.add(row.hint); usedSet.add(norm(row.hint)); }
          if (row.answer) usedSet.add(`ans:${norm(row.answer)}`);
        }
        if (qs.vcnv.centerQuestion) {
          usedSet.add(qs.vcnv.centerQuestion.q);
          usedSet.add(norm(qs.vcnv.centerQuestion.q));
          usedSet.add(`ans:${norm(qs.vcnv.centerQuestion.a)}`);
        }
      }
      for (const t of qs.tangToc ?? []) {
        if (t.q) { usedSet.add(t.q); usedSet.add(norm(t.q)); }
        const ans = t.answer || (t as any).a;
        if (ans) usedSet.add(`ans:${norm(ans)}`);
      }

      if (this.state.openedQuestionKeys) {
        for (const k of this.state.openedQuestionKeys) {
          usedSet.add(k);
          usedSet.add(norm(k));
        }
      }
      // Đáp án của mọi câu đã mở ở các vòng trước cũng không được lặp lại trong gói Về Đích
      const vdGuard = this.duplicateGuard();
      for (const a of vdGuard.openedA) usedSet.add(`ans:${a}`);
      // Gói đã bốc cho các thí sinh khác trong Về Đích (chưa mở nhưng đã được chiếm chỗ)
      for (const pkg of Object.values(vd.packages ?? {})) {
        for (const p of pkg ?? []) {
          if (p?.q?.q) {
            const ident = p.q.media ? `${p.q.q}::${p.q.media}` : p.q.q;
            usedSet.add(ident);
            usedSet.add(norm(ident));
            if (p.q.a) usedSet.add(`ans:${norm(p.q.a)}`);
          }
        }
      }

      const pkg = pickBalancedVeDichPackage(qs.veDich, points, usedSet, vd.turnIdx);
      vd.usedKeys = [...usedSet];
      return pkg;
    }
    const pool = qs.veDich;
    const fallbackUsedSet = new Set<string>([
      ...(this.state.openedQuestionKeys ?? []).map((k) => norm(k)),
      ...(this.state.openedQuestionKeys ?? []),
      ...(vd.usedKeys ?? []),
    ]);
    return points.map((p) => {
      const key = String(p);
      const list = pool[key] ?? [];
      let ptr = vd.pointers[key] ?? 0;
      while (ptr < list.length) {
        const item = list[ptr];
        const isUsed = item?.q && (fallbackUsedSet.has(item.q) || fallbackUsedSet.has(norm(item.q)));
        if (!isUsed) break;
        ptr++;
      }
      const raw: VeDichQuestion = list[ptr] ?? { q: "Câu hỏi dự phòng", a: "Đáp án", type: "theory" };
      const q = tagQAWithAI(raw, false);
      vd.pointers[key] = ptr + 1;
      fallbackUsedSet.add(q.q);
      fallbackUsedSet.add(norm(q.q));
      return { points: p, q };
    });
  }

  /** Called for both host and player package picks. */
  setPackage(points: number[], now: number): ActionResult {
    const st = this.state;
    const vd = st.veDich;
    if (st.currentRound !== "veDich" || !vd) return fail("Không ở vòng Về Đích");
    if (vd.phase !== "choosing" && !(vd.phase === "idle" && vd.onStage)) return fail("Chưa đến lúc chọn gói");
    const rs = this.ruleset.veDich;
    let resolvedPoints = points;
    if (rs.selectionMode === "presetPackages" && rs.presetPackages) {
      if (points.length === 1 && rs.presetPackages[String(points[0])]) {
        resolvedPoints = rs.presetPackages[String(points[0])];
      } else {
        const matched = Object.values(rs.presetPackages).find(
          (preset) => preset.length === points.length && preset.every((v, i) => v === points[i])
        );
        if (!matched) {
          const validKeys = Object.keys(rs.presetPackages).join("/");
          return fail(`Mùa ${this.ruleset.id} yêu cầu chọn 1 trong các gói cố định: ${validKeys} điểm`);
        }
        resolvedPoints = matched;
      }
    } else {
      let qPerSeat = rs.questionsPerSeat;
      let opts = rs.pointOptions;
      if (this.ruleset.id === "O22") {
        const q = st.o22Quarter ?? 1;
        if (q === 1) {
          qPerSeat = 2;
          opts = [20, 40];
        } else {
          qPerSeat = 3;
          opts = [20, 30];
        }
      }
      if (resolvedPoints.length !== qPerSeat || resolvedPoints.some((p) => !opts.includes(p)))
        return fail(`Gói phải gồm ${qPerSeat} câu với mức điểm ${opts.join("/")}`);
    }
    const ownerSeat = this.vdSeat(vd);
    vd.packages[ownerSeat] = this.allocatePackage(vd, resolvedPoints);
    vd.qIdx = -1;
    vd.current = null;
    vd.phase = "packageReady";
    vd.packageReadyAt = now;
    st.vdPackageTimer = null;
    const totalPkg = resolvedPoints.reduce((s, p) => s + p, 0);
    this.pushTranscript({
      at: now,
      round: "veDich",
      roundLabel: ROUND_LABELS.veDich,
      segmentLabel: `${this.seatName(ownerSeat)} chọn gói Về Đích`,
      entryKind: "package_select",
      actorSeat: ownerSeat,
      actorName: this.seatName(ownerSeat),
      packagePoints: [...resolvedPoints],
      packageLabel: `Gói ${totalPkg}đ (${resolvedPoints.join(" - ")})`,
      verdict: "info",
      note: `${this.seatName(ownerSeat)} chọn gói câu hỏi ${resolvedPoints.join(" - ")} điểm (Tổng ${totalPkg}đ).`,
    });
    this.cue("4_VeDich/open_question");
    this.touch(now);
    return OK;
  }

  private vdAction(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const vd = st.veDich;
    if (st.currentRound !== "veDich" || !vd) return fail("Không ở vòng Về Đích");
    const rs = this.ruleset.veDich;
    const cur = vd.current;
    const owner = this.vdSeat(vd);

    switch (type) {
      case "vd:showPackageGraphic": {
        vd.phase = "choosing";
        this.setGraphicsOnAir(true, "auto");
        st.studioCameraManual = false;
        this.cue("4_VeDich/choose_package");
        return OK;
      }
      case "vd:confirmPackage": {
        this.setGraphicsOnAir(true, "auto");
        const pts = ((a.points as number[]) ?? []).map(Number);
        return this.setPackage(pts, now);
      }
      case "vd:onStage": {
        vd.onStage = true;
        vd.onStageAt = now;
        st.studioCamera = 1;
        st.studioCameraManual = false;
        this.cue("4_VeDich/on_stage");
        return OK;
      }
      case "vd:finishTurn": {
        this.flushPendingVeDichScores();
        vd.onStage = false;
        vd.onStageAt = null;
        vd.phase = "seatDone";
        vd.practiceTimerActive = false;
        vd.hopeStarActive = false;
        vd.deductedOnSteal = false;
        vd.lastVerdict = null;
        vd.steal = null;
        this.cue("4_VeDich/finish_turn");
        return OK;
      }
      case "vd:blank": {
        vd.lastVerdict = null;
        if (vd.steal) vd.steal.buzzedSeat = null;
        this.cue("6_NhacKhac/blank_space");
        return OK;
      }
      case "vd:practiceTimer": {
        const isThinking = vd.phase === "thinking";
        const isStealerAnswering = vd.phase === "stealing" && vd.steal?.buzzedSeat != null;
        if (!isThinking && !isStealerAnswering) {
          return fail("Chỉ bấm Tính giờ thực hành khi đang chờ trả lời hoặc đã có thí sinh bấm chuông");
        }
        const pts = vd.current?.points ?? 20;
        const isS22Q1 = st.rulesetId === "O22" && (st.o22Quarter ?? 1) === 1;
        const resolvePracticeMs = (stealer: boolean): number => {
          if (stealer) {
            if (pts <= 10) return 15000;
            if (isS22Q1) return pts >= 40 ? 40000 : 20000;
            return pts >= 30 ? 40000 : 20000;
          }
          if (pts <= 10) return 20000;
          if (isS22Q1) return pts >= 40 ? 60000 : 30000;
          return pts >= 30 ? 60000 : 30000;
        };
        if (isThinking) {
          if (timerRunning(vd.timer)) {
            pauseTimer(vd.timer, now);
          } else {
            if (!vd.practiceTimerActive) {
              vd.timer = mkTimer(resolvePracticeMs(false));
            }
            vd.practiceTimerActive = true;
            startTimer(vd.timer, now);
            const s = Math.round(vd.timer.totalMs / 1000);
            this.cue(`4_VeDich/${s}s_practice`, "bgm");
          }
        } else if (vd.steal) {
          if (timerRunning(vd.steal.timer)) {
            pauseTimer(vd.steal.timer, now);
          } else {
            if (!vd.practiceTimerActive) {
              vd.steal.timer = mkTimer(resolvePracticeMs(true));
            }
            vd.practiceTimerActive = true;
            startTimer(vd.steal.timer, now);
            const s = Math.round(vd.steal.timer.totalMs / 1000);
            this.cue(`4_VeDich/${s}s_practice`, "bgm");
          }
        }
        return OK;
      }
      case "vd:setSeat": {
        const idx = vd.order.indexOf(Number(a.seat));
        if (idx < 0) return fail("Thí sinh không hợp lệ");
        vd.turnIdx = idx;
        vd.onStage = false;
        vd.phase = vd.packages[vd.order[idx]] ? "packageReady" : "idle";
        vd.qIdx = -1;
        vd.current = null;
        vd.practiceTimerActive = false;
        vd.hopeStarActive = false;
        vd.deductedOnSteal = false;
        vd.lastVerdict = null;
        vd.steal = null;
        return OK;
      }
      case "vd:choosePackage":
        return this.setPackage(((a.points as number[]) ?? []).map(Number), now);
      case "vd:startQuestion": {
        this.flushPendingVeDichScores();
        this.setGraphicsOnAir(true, "auto");
        st.manualMediaState = undefined;
        const pkg = vd.packages[owner];
        if (!pkg) return fail("Thí sinh chưa chọn gói");
        if (vd.phase === "thinking" || vd.phase === "stealing") return fail("Câu hỏi đang diễn ra");
        const prevPhase = vd.phase;
        vd.qIdx += 1;
        if (vd.qIdx >= pkg.length) {
          vd.onStage = false;
          vd.onStageAt = null;
          vd.phase = "seatDone";
          vd.current = null;
          vd.steal = null;
          vd.hopeStarActive = false;
          vd.hopeStarPendingQIdx = null;
          this.cue("4_VeDich/finish_turn");
          return OK;
        }
        vd.current = pkg[vd.qIdx];
        if (vd.current?.q) {
          vd.current.q.used = true;
          this.recordOpenedQuestion(vd.current.q.q);
        }
        vd.phase = "thinking";
        vd.practiceTimerActive = false;
        let thinkDuration = rs.thinkMs[String(vd.current.points)] ?? 15000;
        const qType = (vd.current.q as any)?.type || (vd.current.q as any)?.questionType;
        if (qType === "arrange" || qType === "match") {
          const itemsCount = (vd.current.q as any)?.items?.length || 5;
          const mult = vd.current.points === 10 ? 3 : vd.current.points === 20 ? 4 : vd.current.points === 30 ? 6 : 10;
          thinkDuration = mult * itemsCount * 1000;
        }
        vd.timer = mkTimer(thinkDuration);
        vd.videoModal = {
          open: false,
          playing: false,
          playedOnce: false,
          autoClose: vd.videoModal?.autoClose ?? true,
          startedAt: null,
        };
        vd.steal = null;
        // Strict single-question Ngôi sao hy vọng consumption: never carry over a previous question's star
        const pendingMatches =
          typeof vd.hopeStarPendingQIdx === "number"
            ? vd.hopeStarPendingQIdx === vd.qIdx
            : prevPhase !== "result" && vd.hopeStarActive;
        vd.hopeStarActive = Boolean(pendingMatches);
        vd.hopeStarPendingQIdx = null;
        vd.deductedOnSteal = false;
        vd.lastVerdict = null;
        st.studioCameraManual = false;
        if (st.showStageGraphics) st.showStageGraphics = false;
        // Note: open_question is played exclusively when package is confirmed (packageReady), NOT replayed on next question
        return OK;
      }
      case "vd:playVideo": {
        if (!vd.current?.q?.media || vd.current.q.mediaType !== "video") {
          return fail("Câu hỏi hiện tại không có video");
        }
        vd.videoModal = {
          open: true,
          playing: true,
          playedOnce: vd.videoModal?.playedOnce ?? false,
          autoClose: vd.videoModal?.autoClose ?? true,
          startedAt: now,
        };
        return OK;
      }
      case "vd:closeVideo": {
        vd.videoModal = {
          open: false,
          playing: false,
          playedOnce: true,
          autoClose: vd.videoModal?.autoClose ?? true,
          startedAt: null,
        };
        return OK;
      }
      case "vd:toggleAutoCloseVideo": {
        const nextAuto = typeof a.enabled === "boolean" ? a.enabled : !(vd.videoModal?.autoClose ?? true);
        vd.videoModal = {
          open: vd.videoModal?.open ?? false,
          playing: vd.videoModal?.playing ?? false,
          playedOnce: vd.videoModal?.playedOnce ?? false,
          autoClose: nextAuto,
          startedAt: vd.videoModal?.startedAt ?? null,
        };
        return OK;
      }
      case "vd:timer": {
        if (vd.phase !== "thinking") return fail("Không có câu hỏi đang chờ");
        if (vd.videoModal?.open) {
          vd.videoModal = { ...vd.videoModal, open: false, playing: false, playedOnce: true, startedAt: null };
        }
        st.studioCameraManual = false;
        if (timerRunning(vd.timer)) pauseTimer(vd.timer, now);
        else {
          if (vd.practiceTimerActive) {
            const normalMs = rs.thinkMs[String(vd.current?.points ?? 20)] ?? 15000;
            vd.timer = mkTimer(normalMs);
          }
          vd.practiceTimerActive = false;
          startTimer(vd.timer, now);
          const s = Math.round(vd.timer.totalMs / 1000);
          this.cue(`4_VeDich/${s}s_tick`, "bgm");
        }
        return OK;
      }
      case "vd:hopeStar": {
        // USER REQUIREMENT: Đặt Ngôi sao hy vọng trước khi hiện câu hỏi kế tiếp hoặc trong lúc suy nghĩ
        const canStar = vd.phase === "thinking" || vd.phase === "packageReady" || vd.phase === "choosing" || vd.phase === "result";
        if (!canStar) return fail("Không thể dùng Ngôi sao hy vọng lúc này");
        if (vd.hopeStarUsed.includes(owner)) return fail("Thí sinh đã dùng Ngôi sao hy vọng");
        vd.hopeStarUsed.push(owner);
        vd.hopeStarActive = true;
        vd.hopeStarPendingQIdx =
          vd.phase === "thinking"
            ? vd.qIdx
            : vd.phase === "packageReady" || vd.phase === "choosing"
            ? 0
            : vd.qIdx + 1;
        this.cue("4_VeDich/star_of_hope");
        return OK;
      }
      case "vd:declineHopeStar": {
        vd.hopeStarActive = false;
        vd.hopeStarPendingQIdx = null;
        this.logMsg(`🚫 ${this.seatName(owner)} không chọn Ngôi sao hy vọng`);
        return OK;
      }
      case "vd:focusOwnerWithGraphics": {
        st.studioCamera = seatToStudioCamera(owner);
        st.studioCameraManual = false;
        this.setGraphicsOnAir(true, "auto");
        this.logMsg(`🎥 Đã chuyển camera về ${this.seatName(owner)} & hiện lại đồ họa (giữ nguyên câu hỏi)`);
        return OK;
      }
      case "vd:correct": {
        if (!cur || vd.phase !== "thinking") return fail("Không có câu hỏi đang chờ");
        if (a.requireTimer && vd.timer.startedAt == null && vd.timer.remainingMs >= vd.timer.totalMs && !vd.practiceTimerActive) {
          return fail("Vui lòng bấm Bắt đầu tính giờ trước khi chấm Đúng/Sai!");
        }
        pauseTimer(vd.timer, now);
        const delta = cur.points * (vd.hopeStarActive ? 2 : 1);
        const usedStar = vd.hopeStarActive;
        const transcriptLenBefore = st.transcript?.length ?? 0;
        vd.lastGradeUndo = {
          seatId: owner,
          scoreDelta: delta,
          prevHopeStar: usedStar,
          prevDeductedOnSteal: vd.deductedOnSteal,
          prevVerdict: vd.lastVerdict,
          transcriptLenBefore,
        };
        this.addScore(owner, delta);
        vd.pendingScoreCommits = undefined;
        const pkgPts = (vd.packages[owner] ?? []).map((x) => x.points);
        this.pushTranscript({
          at: now,
          round: "veDich",
          roundLabel: ROUND_LABELS.veDich,
          segmentLabel: `${this.seatName(owner)} — Câu ${vd.qIdx + 1} (${cur.points}đ)`,
          questionNumber: vd.qIdx + 1,
          entryKind: "question",
          questionText: cur.q.q,
          correctAnswer: cur.q.a,
          subject: cur.q.subject,
          kdZone: cur.q.kdZone,
          vdZone: cur.q.vdZone,
          media: cur.q.media,
          packagePoints: pkgPts,
          packageLabel: `Gói ${pkgPts.join(" - ")}`,
          questionPoints: cur.points,
          hopeStar: usedStar,
          actorSeat: owner,
          actorName: this.seatName(owner),
          verdict: "correct",
          scoreChanges: { [owner]: delta },
        });
        vd.practiceTimerActive = false;
        vd.hopeStarActive = false;
        vd.phase = "result";
        vd.lastVerdict = "correct";
        this.cue("4_VeDich/correct", "sound");
        return OK;
      }
      case "vd:wrong": {
        if (!cur || vd.phase !== "thinking") return fail("Không có câu hỏi đang chờ");
        if (a.requireTimer && vd.timer.startedAt == null && vd.timer.remainingMs >= vd.timer.totalMs && !vd.practiceTimerActive) {
          return fail("Vui lòng bấm Bắt đầu tính giờ trước khi chấm Đúng/Sai!");
        }
        pauseTimer(vd.timer, now);
        vd.lastGradeUndo = {
          seatId: owner,
          scoreDelta: 0,
          prevHopeStar: vd.hopeStarActive,
          prevDeductedOnSteal: vd.deductedOnSteal,
          prevVerdict: vd.lastVerdict,
          transcriptLenBefore: st.transcript?.length ?? 0,
        };
        const pkgPts = (vd.packages[owner] ?? []).map((x) => x.points);
        this.pushTranscript({
          at: now,
          round: "veDich",
          roundLabel: ROUND_LABELS.veDich,
          segmentLabel: `${this.seatName(owner)} — Câu ${vd.qIdx + 1} (${cur.points}đ)`,
          questionNumber: vd.qIdx + 1,
          entryKind: "question",
          questionText: cur.q.q,
          correctAnswer: cur.q.a,
          subject: cur.q.subject,
          kdZone: cur.q.kdZone,
          vdZone: cur.q.vdZone,
          media: cur.q.media,
          packagePoints: pkgPts,
          packageLabel: `Gói ${pkgPts.join(" - ")}`,
          questionPoints: cur.points,
          hopeStar: vd.hopeStarActive,
          actorSeat: owner,
          actorName: this.seatName(owner),
          verdict: "wrong",
          note: `${this.seatName(owner)} trả lời chưa chính xác (Chờ mở quyền bấm chuông cướp điểm).`,
        });
        vd.practiceTimerActive = false;
        vd.phase = "result";
        vd.lastVerdict = "wrong";
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "vd:openSteal": {
        if (!cur) return fail("Không có câu hỏi");
        if (a.requireTimer && vd.phase === "thinking" && vd.timer.startedAt == null && vd.timer.remainingMs >= vd.timer.totalMs && !vd.practiceTimerActive) {
          return fail("Vui lòng bấm Bắt đầu tính giờ trước khi chấm Sai & Mở cướp điểm!");
        }
        const okPhase =
          vd.phase === "thinking" ||
          vd.phase === "stealing" ||
          (vd.phase === "result" && vd.lastVerdict === "wrong");
        if (!okPhase) return fail("Chỉ mở cướp điểm sau khi thí sinh trả lời sai/hết giờ");
        pauseTimer(vd.timer, now);
        vd.practiceTimerActive = false;
        const deductedNow = vd.hopeStarActive && !vd.deductedOnSteal;
        if (vd.phase === "thinking") {
          vd.lastGradeUndo = {
            seatId: owner,
            scoreDelta: deductedNow ? -cur.points : 0,
            prevHopeStar: vd.hopeStarActive,
            prevDeductedOnSteal: vd.deductedOnSteal,
            prevVerdict: vd.lastVerdict,
            transcriptLenBefore: st.transcript?.length ?? 0,
          };
        } else if (deductedNow && vd.lastGradeUndo) {
          vd.lastGradeUndo.scoreDelta -= cur.points;
        }
        if (deductedNow) {
          this.addScore(owner, -cur.points);
          vd.deductedOnSteal = true;
        }
        const t = mkTimer(rs.stealMs);
        startTimer(t, now);
        vd.steal = { timer: t, open: true, buzzedSeat: null };
        vd.phase = "stealing";
        vd.lastVerdict = null;
        st.studioCameraManual = false;
        this.setGraphicsOnAir(true, "auto");
        this.cue("4_VeDich/5s_steal", "bgm");
        return OK;
      }
      case "vd:undoGrade": {
        const undo = vd.lastGradeUndo;
        if (!undo || !cur) return fail("Không có thao tác chấm Về Đích nào để hoàn tác");
        const hadPending = Boolean(vd.pendingScoreCommits?.some((c) => c.seatId === undo.seatId));
        if (hadPending) {
          vd.pendingScoreCommits = undefined;
        } else if (undo.scoreDelta !== 0) {
          this.addScore(undo.seatId, -undo.scoreDelta);
        }
        if (st.transcript && st.transcript.length > undo.transcriptLenBefore) {
          st.transcript.length = undo.transcriptLenBefore;
        }
        vd.hopeStarActive = undo.prevHopeStar;
        vd.deductedOnSteal = undo.prevDeductedOnSteal;
        vd.steal = null;
        vd.phase = "thinking";
        vd.lastVerdict = null;
        vd.lastGradeUndo = null;
        this.setGraphicsOnAir(true, "auto");
        this.cue("", "stop");
        return OK;
      }
      case "vd:closeSteal": {
        if (!cur) return fail("Không có câu hỏi");
        if (vd.steal?.buzzedSeat != null && !a.force) {
          return fail("Đã có thí sinh bấm chuông giành quyền trả lời");
        }
        if (vd.steal) {
          pauseTimer(vd.steal.timer, now);
          vd.steal.timer.remainingMs = 0;
          vd.steal.open = false;
          vd.steal.buzzedSeat = null;
          vd.steal.buzzHoldUntil = undefined;
        }
        vd.practiceTimerActive = false;
        vd.phase = "result";
        vd.lastVerdict = "noSteal";
        vd.hopeStarActive = false;
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "vd:correctSteal": {
        if (!cur || !vd.steal || vd.steal.buzzedSeat == null) return fail("Chưa có ai bấm cướp");
        const stealer = vd.steal.buzzedSeat;
        const ownerPenalty = !vd.deductedOnSteal ? -cur.points : 0;
        if (!vd.deductedOnSteal) {
          this.addScore(owner, -cur.points);
        }
        this.addScore(stealer, cur.points);
        vd.pendingScoreCommits = undefined;
        const pkgPts = (vd.packages[owner] ?? []).map((x) => x.points);
        const scoreChanges: Record<number, number> = { [stealer]: cur.points };
        if (ownerPenalty !== 0) scoreChanges[owner] = ownerPenalty;
        else if (vd.deductedOnSteal) scoreChanges[owner] = -cur.points;
        this.pushTranscript({
          at: now,
          round: "veDich",
          roundLabel: ROUND_LABELS.veDich,
          segmentLabel: `${this.seatName(owner)} — Câu ${vd.qIdx + 1} (${cur.points}đ) · Cướp điểm`,
          questionNumber: vd.qIdx + 1,
          entryKind: "question",
          questionText: cur.q.q,
          correctAnswer: cur.q.a,
          subject: cur.q.subject,
          kdZone: cur.q.kdZone,
          vdZone: cur.q.vdZone,
          media: cur.q.media,
          packagePoints: pkgPts,
          packageLabel: `Gói ${pkgPts.join(" - ")}`,
          questionPoints: cur.points,
          hopeStar: vd.hopeStarActive,
          actorSeat: owner,
          actorName: this.seatName(owner),
          buzzedSeat: stealer,
          buzzedName: this.seatName(stealer),
          buzzerEvents: [{ order: 1, seat: stealer, name: this.seatName(stealer), verdict: "correct" }],
          verdict: "steal_correct",
          scoreChanges,
        });
        vd.hopeStarActive = false;
        vd.steal.open = false;
        vd.steal.buzzHoldUntil = undefined;
        pauseTimer(vd.steal.timer, now);
        vd.phase = "result";
        vd.lastVerdict = "stealCorrect";
        this.setGraphicsOnAir(true, "auto");
        this.cue("4_VeDich/correct");
        return OK;
      }
      case "vd:wrongSteal": {
        if (!cur || !vd.steal || vd.steal.buzzedSeat == null) return fail("Chưa có ai bấm cướp");
        const stealer = vd.steal.buzzedSeat;
        const penalty = -Math.floor(cur.points / rs.stealPenaltyDivisor);
        this.addScore(stealer, penalty);
        vd.pendingScoreCommits = undefined;
        const pkgPts = (vd.packages[owner] ?? []).map((x) => x.points);
        const scoreChanges: Record<number, number> = { [stealer]: penalty };
        if (vd.deductedOnSteal) scoreChanges[owner] = -cur.points;
        this.pushTranscript({
          at: now,
          round: "veDich",
          roundLabel: ROUND_LABELS.veDich,
          segmentLabel: `${this.seatName(owner)} — Câu ${vd.qIdx + 1} (${cur.points}đ) · Cướp điểm sai`,
          questionNumber: vd.qIdx + 1,
          entryKind: "question",
          questionText: cur.q.q,
          correctAnswer: cur.q.a,
          subject: cur.q.subject,
          kdZone: cur.q.kdZone,
          vdZone: cur.q.vdZone,
          media: cur.q.media,
          packagePoints: pkgPts,
          packageLabel: `Gói ${pkgPts.join(" - ")}`,
          questionPoints: cur.points,
          hopeStar: vd.hopeStarActive,
          actorSeat: owner,
          actorName: this.seatName(owner),
          buzzedSeat: stealer,
          buzzedName: this.seatName(stealer),
          buzzerEvents: [{ order: 1, seat: stealer, name: this.seatName(stealer), verdict: "wrong" }],
          verdict: "steal_wrong",
          scoreChanges,
        });
        vd.hopeStarActive = false;
        vd.steal.open = false;
        vd.steal.buzzHoldUntil = undefined;
        pauseTimer(vd.steal.timer, now);
        vd.phase = "result";
        vd.lastVerdict = "stealWrong";
        this.cue("4_VeDich/wrong");
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "vd:nextSeat": {
        this.flushPendingVeDichScores();
        if (!vd.playedSeats) vd.playedSeats = [];
        if (!vd.playedSeats.includes(owner)) vd.playedSeats.push(owner);
        vd.turnIdx += 1;
        vd.onStage = false;
        vd.qIdx = -1;
        vd.current = null;
        vd.steal = null;
        vd.hopeStarActive = false;
        vd.deductedOnSteal = false;
        vd.lastVerdict = null;
        if (vd.turnIdx >= vd.order.length) {
          this.finishRound(now);
          return OK;
        }
        if (rs.turnOrderMode === "highest_unplayed") {
          const remaining = this.activeSeatIds.filter((id) => !vd.playedSeats!.includes(id));
          if (remaining.length > 0) {
            remaining.sort((a, b) => (this.seat(b)?.score ?? 0) - (this.seat(a)?.score ?? 0) || a - b);
            const nextBest = remaining[0];
            const swapIdx = vd.order.indexOf(nextBest, vd.turnIdx);
            if (swapIdx >= vd.turnIdx) {
              const tmp = vd.order[vd.turnIdx];
              vd.order[vd.turnIdx] = vd.order[swapIdx];
              vd.order[swapIdx] = tmp;
            }
          }
        }
        vd.phase = vd.packages[vd.order[vd.turnIdx]] ? "packageReady" : "idle";
        return OK;
      }
    }
    return fail("Hành động Về Đích không hợp lệ");
  }

  // ───────────────────────── CÂU HỎI PHỤ ─────────────────────────
  private chpLimit(): ChpQuestionLimit {
    return this.state.chpQuestionLimit === "unlimited" ? "unlimited" : 3;
  }

  /**
   * Khi ở chế độ Câu hỏi phụ không giới hạn và đã dùng hết kho cauHoiPhu,
   * lấy tiếp câu chưa mở từ các kho Khởi Động / Về Đích để không bị dừng đột ngột.
   */
  private drawChpUnlimitedFallbackQuestion(cp: CauHoiPhuState): QA | null {
    const qs = this.config.questionSet;
    const guard = this.duplicateGuard();
    const inCp = new Set(cp.questions.map((q) => this.normQ(q.q)));
    const pool: QA[] = [];
    const seen = new Set<string>();
    const push = (item?: QA | null) => {
      if (!item?.q) return;
      const k = this.normQ(item.q);
      if (seen.has(k) || inCp.has(k) || guard.openedQ.has(k)) return;
      seen.add(k);
      pool.push(item);
    };
    for (const q of qs.cauHoiPhu ?? []) push(q);
    for (const q of qs.khoiDong?.shared ?? []) push(q);
    for (const list of Object.values(qs.khoiDong?.solo ?? {})) for (const q of list) push(q);
    for (const tier of Object.values(qs.veDich ?? {})) for (const q of tier) push(q);
    if (pool.length === 0) return null;
    const strict = pool.filter(
      (q) => !(q.a && guard.openedA.has(this.normQ(q.a))) && !guard.reservedQ.has(this.normQ(q.q))
    );
    const chosen = strict[0] ?? pool.find((q) => !guard.reservedQ.has(this.normQ(q.q))) ?? pool[0];
    return chosen ? tagQAWithAI(chosen, false) : null;
  }

  private chpAction(type: string, a: HostAction, now: number): ActionResult {
    const st = this.state;
    const cp = st.cauHoiPhu;
    if (st.currentRound !== "cauHoiPhu" || !cp) return fail("Không ở vòng Câu hỏi phụ");

    switch (type) {
      case "chp:selectSeats": {
        if (Array.isArray(a.seats)) {
          const validSeats = Array.from(new Set((a.seats as number[]).map(Number))).filter((id) =>
            Boolean(this.seat(id)?.name)
          );
          cp.tied = validSeats;
          cp.seatsConfirmed = validSeats.length >= 1;
          cp.seatsConfirmedAt = now;
          this.setGraphicsOnAir(true, "auto");
          if (validSeats.length > 0) {
            const names = validSeats.map((id) => this.seatName(id)).join(", ");
            this.logMsg(`✅ Chọn thí sinh Câu hỏi phụ thành công (${validSeats.length}): ${names}`);
          }
        }
        return OK;
      }
      case "chp:openNext": {
        if (cp.phase === "idle" && cp.qIdx >= 0 && cp.qIdx < cp.questions.length) {
          return this.chpAction("chp:show", a, now);
        }
        const nextRes = this.chpAction("chp:next", a, now);
        if (!nextRes.ok) return nextRes;
        if (cp.phase === "idle" && cp.qIdx >= 0 && cp.qIdx < cp.questions.length) {
          return this.chpAction("chp:show", a, now);
        }
        return OK;
      }
      case "chp:blank": {
        if (a.resetBuzz === true) {
          cp.buzzedSeat = null;
          cp.buzzedAt = undefined;
          cp.buzzHoldUntil = undefined;
        }
        this.setGraphicsOnAir(true, "auto");
        this.cue("6_NhacKhac/blank_space");
        return OK;
      }
      case "chp:buzzer": {
        cp.buzzOpen = !cp.buzzOpen;
        cp.buzzedSeat = null;
        cp.buzzedAt = undefined;
        cp.buzzHoldUntil = undefined;
        this.setGraphicsOnAir(true, "auto");
        if (cp.buzzOpen) this.cue("5_CauHoiPhu/bell_ring");
        return OK;
      }
      case "chp:next": {
        st.manualMediaState = undefined;
        const limit = this.chpLimit();
        const nextIdx = cp.qIdx + 1;
        if (limit !== "unlimited" && nextIdx >= limit) {
          cp.phase = "done";
          cp.buzzOpen = false;
          pauseTimer(cp.timer, now);
          this.logMsg(`Đã hoàn thành đủ ${limit} câu hỏi phụ.`);
          return OK;
        }
        if (nextIdx >= cp.questions.length) {
          if (limit === "unlimited") {
            const extra = this.drawChpUnlimitedFallbackQuestion(cp);
            if (extra) cp.questions.push(extra);
          }
          if (nextIdx >= cp.questions.length) {
            cp.phase = "done";
            cp.buzzOpen = false;
            pauseTimer(cp.timer, now);
            return OK;
          }
        }
        cp.qIdx = nextIdx;
        cp.phase = "idle";
        resetTimer(cp.timer);
        cp.buzzOpen = false;
        cp.buzzedSeat = null;
        cp.buzzedAt = undefined;
        cp.buzzHoldUntil = undefined;
        cp.buzzedThisQuestion = [];
        cp.winner = null;
        cp.drawLots = null;
        this.setGraphicsOnAir(true, "auto");
        return OK;
      }
      case "chp:show": {
        if (cp.qIdx < 0) return fail("Hãy bấm Câu tiếp theo trước");
        cp.phase = "question";
        this.setGraphicsOnAir(true, "auto");
        const curQ = cp.questions[cp.qIdx];
        if (curQ) {
          curQ.used = true;
          this.recordOpenedQuestion(curQ.q);
        }
        this.cue("5_CauHoiPhu/open_question");
        return OK;
      }
      case "chp:timer": {
        if (cp.phase !== "question") return fail("Hãy hiện câu hỏi trước");
        if (timerRunning(cp.timer)) {
          pauseTimer(cp.timer, now);
          cp.buzzOpen = false;
        } else {
          startTimer(cp.timer, now);
          if (cp.buzzedSeat == null) cp.buzzOpen = true;
          this.cue("5_CauHoiPhu/15s_tick", "bgm");
        }
        return OK;
      }
      case "chp:correct": {
        if (cp.buzzedSeat == null) return fail("Chưa có ai bấm chuông");
        const winnerSeat = cp.buzzedSeat;
        const curQ = cp.questions[cp.qIdx];
        cp.winner = winnerSeat;
        cp.buzzedAt = undefined;
        cp.buzzHoldUntil = undefined;
        this.setGraphicsOnAir(true, "auto");
        cp.phase = "result";
        cp.buzzOpen = false;
        pauseTimer(cp.timer, now);
        this.pushTranscript({
          at: now,
          round: "cauHoiPhu",
          roundLabel: ROUND_LABELS.cauHoiPhu,
          segmentLabel: `Câu hỏi phụ số ${cp.qIdx + 1}`,
          questionNumber: cp.qIdx + 1,
          entryKind: "question",
          questionText: curQ?.q ?? "",
          correctAnswer: curQ?.a ?? "",
          subject: curQ?.subject,
          kdZone: curQ?.kdZone,
          vdZone: curQ?.vdZone,
          actorSeat: winnerSeat,
          actorName: this.seatName(winnerSeat),
          buzzedSeat: winnerSeat,
          buzzedName: this.seatName(winnerSeat),
          buzzerEvents: cp.buzzedThisQuestion.map((sId, i) => ({
            order: i + 1,
            seat: sId,
            name: this.seatName(sId),
            verdict: sId === winnerSeat ? "correct" : "wrong",
          })),
          verdict: "correct",
          note: `${this.seatName(winnerSeat)} trả lời đúng Câu hỏi phụ và giành chiến thắng chung cuộc!`,
        });
        this.cue("5_CauHoiPhu/correct");
        return OK;
      }
      case "chp:wrong": {
        if (cp.buzzedSeat == null) return fail("Chưa có ai bấm chuông");
        const wrongSeat = cp.buzzedSeat;
        const curQ = cp.questions[cp.qIdx];
        cp.buzzedSeat = null;
        cp.buzzedAt = undefined;
        cp.buzzHoldUntil = undefined;
        this.setGraphicsOnAir(true, "auto");
        this.cue("5_CauHoiPhu/wrong");
        this.pushTranscript({
          at: now,
          round: "cauHoiPhu",
          roundLabel: ROUND_LABELS.cauHoiPhu,
          segmentLabel: `Câu hỏi phụ số ${cp.qIdx + 1}`,
          questionNumber: cp.qIdx + 1,
          entryKind: "question",
          questionText: curQ?.q ?? "",
          correctAnswer: curQ?.a ?? "",
          subject: curQ?.subject,
          kdZone: curQ?.kdZone,
          vdZone: curQ?.vdZone,
          actorSeat: wrongSeat,
          actorName: this.seatName(wrongSeat),
          buzzedSeat: wrongSeat,
          buzzedName: this.seatName(wrongSeat),
          buzzerEvents: cp.buzzedThisQuestion.map((sId, i) => ({
            order: i + 1,
            seat: sId,
            name: this.seatName(sId),
            verdict: "wrong",
          })),
          verdict: "wrong",
        });
        const remaining = cp.tied.filter((id) => !cp.buzzedThisQuestion.includes(id));
        if (remaining.length === 0) {
          cp.buzzOpen = false;
          cp.phase = "result";
        } else {
          cp.buzzOpen = true;
          if (cp.timer.remainingMs < 2500) {
            cp.timer.remainingMs = Math.min(cp.timer.totalMs || 15000, 2500);
          }
          startTimer(cp.timer, now);
          this.cue("5_CauHoiPhu/15s_tick", "bgm");
        }
        return OK;
      }
      case "chp:drawStart": {
        if (cp.winner != null) return fail("Đã xác định thí sinh chiến thắng Câu hỏi phụ");
        const tiedSeats = (cp.tied && cp.tied.length >= 2 ? cp.tied : this.activeSeatIds).slice();
        if (tiedSeats.length < 2) return fail("Cần tối thiểu 2 thí sinh để bốc thăm");
        cp.tied = tiedSeats;
        cp.seatsConfirmed = true;
        cp.phase = "drawLots";
        cp.buzzOpen = false;
        cp.buzzedSeat = null;
        cp.buzzedAt = undefined;
        cp.buzzHoldUntil = undefined;
        pauseTimer(cp.timer, now);
        st.roundStatus.cauHoiPhu = "active";
        // Build N envelopes: strictly 1 "winner", remaining N-1 "thanks", Fisher-Yates shuffled
        const outcomes: Array<"winner" | "thanks"> = [
          "winner",
          ...Array.from({ length: tiedSeats.length - 1 }, () => "thanks" as const),
        ];
        for (let i = outcomes.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
        }
        cp.drawLots = {
          phase: "waitingBell",
          bellOpen: false,
          buzzOrder: [],
          currentPickerIdx: 0,
          cards: outcomes.map((outcome, id) => ({
            id,
            pickedBySeat: null,
            outcome,
            revealed: false,
          })),
          winnerSeat: null,
          startedAt: now,
        };
        this.setGraphicsOnAir(true, "auto");
        this.cue("5_CauHoiPhu/open_question");
        this.logMsg(`🎲 Bắt đầu Bốc thăm Câu hỏi phụ cho ${tiedSeats.length} thí sinh.`);
        return OK;
      }
      case "chp:drawOpenBell": {
        if (cp.phase !== "drawLots" || !cp.drawLots) return fail("Chưa mở phiên bốc thăm");
        cp.drawLots.phase = "waitingBell";
        cp.drawLots.bellOpen = true;
        cp.drawLots.bellStartedAt = now;
        this.setGraphicsOnAir(true, "auto");
        this.cue("5_CauHoiPhu/bell_ring");
        return OK;
      }
      case "chp:drawFillOrder": {
        if (cp.phase !== "drawLots" || !cp.drawLots) return fail("Chưa mở phiên bốc thăm");
        const dl = cp.drawLots;
        for (const sid of cp.tied) {
          if (!dl.buzzOrder.includes(sid)) dl.buzzOrder.push(sid);
        }
        dl.bellOpen = false;
        dl.phase = "picking";
        dl.currentPickerIdx = Math.min(dl.currentPickerIdx, Math.max(0, dl.buzzOrder.length));
        dl.pickedStartedAt = now;
        return OK;
      }
      case "chp:drawPick": {
        if (cp.phase !== "drawLots" || !cp.drawLots) return fail("Chưa mở phiên bốc thăm");
        const dl = cp.drawLots;
        const seatId = a.seatId != null ? Number(a.seatId) : dl.buzzOrder[dl.currentPickerIdx];
        const cardId = a.cardId != null ? Number(a.cardId) : undefined;
        return this.playerPickChpDraw(seatId, cardId, now);
      }
      case "chp:drawReveal": {
        if (cp.phase !== "drawLots" || !cp.drawLots) return fail("Chưa mở phiên bốc thăm");
        const dl = cp.drawLots;
        // Fill any remaining unpicked seats cleanly before revealing
        for (const sid of cp.tied) {
          if (!dl.buzzOrder.includes(sid)) dl.buzzOrder.push(sid);
        }
        for (const sid of dl.buzzOrder) {
          if (!dl.cards.some((c) => c.pickedBySeat === sid)) {
            const avail = dl.cards.find((c) => c.pickedBySeat == null);
            if (avail) {
              avail.pickedBySeat = sid;
              dl.currentPickerIdx += 1;
              avail.orderIndex = dl.currentPickerIdx;
            }
          }
        }
        for (const c of dl.cards) {
          c.revealed = true;
        }
        const winCard = dl.cards.find((c) => c.outcome === "winner") ?? null;
        const winSeat = winCard?.pickedBySeat ?? null;
        dl.phase = "revealed";
        dl.bellOpen = false;
        dl.winnerSeat = winSeat;
        dl.revealedAt = now;
        if (winSeat != null) {
          cp.winner = winSeat;
          cp.buzzedSeat = winSeat;
        }
        cp.phase = "result";
        this.setGraphicsOnAir(true, "auto");
        this.cue("5_CauHoiPhu/correct");
        if (winSeat != null) {
          this.logMsg(`🏆 Bốc thăm Câu hỏi phụ: ${this.seatName(winSeat)} mở trúng lá thăm "Bạn là người chiến thắng!"`);
          this.pushTranscript({
            at: now,
            round: "cauHoiPhu",
            roundLabel: ROUND_LABELS.cauHoiPhu,
            segmentLabel: "Bốc thăm phân định thắng thua",
            questionNumber: Math.max(1, cp.qIdx + 1),
            entryKind: "question",
            questionText: "Bốc thăm may mắn sau 3 Câu hỏi phụ",
            correctAnswer: "Bạn là người chiến thắng!",
            actorSeat: winSeat,
            actorName: this.seatName(winSeat),
            verdict: "correct",
            note: `${this.seatName(winSeat)} bốc trúng lá thăm chiến thắng và giành Vòng nguyệt quế!`,
          });
        }
        return OK;
      }
      case "chp:finish":
        this.finishRound(now);
        return OK;
    }
    void a;
    return fail("Hành động Câu hỏi phụ không hợp lệ");
  }

  // ── player actions ──
  playerBuzz(seatId: number, now: number): ActionResult {
    const st = this.state;
    if (!this.seat(seatId)?.name) return fail("Ghế trống");

    // Chế độ Test Chuông: cho phép bấm thử chuông ở mọi vòng mà không khóa quyền chơi thật
    if (st.bellTestMode) {
      if (!st.bellTestLogs) st.bellTestLogs = [];
      if (!st.bellTestLogs.some((b) => b.seat === seatId)) {
        st.bellTestLogs.push({ seat: seatId, at: now, order: st.bellTestLogs.length + 1 });
      }
      const soundMap: Record<string, string> = {
        khoiDong: "1_KhoiDong/bell_ring",
        vcnv: "2_VuotChuongNgaiVat/bell_ring",
        veDich: "4_VeDich/bell_ring",
        cauHoiPhu: "5_CauHoiPhu/bell_ring",
      };
      this.cue(soundMap[st.currentRound || "khoiDong"] || "1_KhoiDong/bell_ring");
      this.touch(now);
      return OK;
    }

    if (st.stage !== "playing") return fail("Chưa trong trận");

    switch (st.currentRound) {
      case "khoiDong": {
        const kd = st.khoiDong;
        if (!kd || kd.phase !== "question") return fail("Chuông chưa mở");
        const curSeg = kd.segments[kd.segIdx];
        if (curSeg.kind === "solo") return fail("Khởi động riêng không có chuông");
        const isGlobalTimeUp = Boolean(
          curSeg.globalMs &&
          kd.globalTimer &&
          (kd.globalTimer.remainingMs <= 0 ||
            (kd.globalTimer.startedAt != null && now - kd.globalTimer.startedAt >= kd.globalTimer.remainingMs))
        );
        if (isGlobalTimeUp) {
          kd.buzzOpen = false;
          kd.buzzUnlockAt = undefined;
          return fail("Đã hết thời gian lượt thi");
        }
        if (kd.lockedSeats.includes(seatId)) return fail("Bạn bị khóa chuông câu này");
        if (kd.buzzedSeat != null) return fail("Đã có người bấm");
        if (kd.buzzUnlockAt) {
          if (now < kd.buzzUnlockAt) return fail("Chuông chưa mở");
          kd.buzzOpen = true;
          kd.buzzUnlockAt = undefined;
        }
        if (!kd.buzzOpen) return fail("Chuông chưa mở");
        kd.buzzedSeat = seatId;
        kd.buzzHoldUntil = now + 500;
        kd.noBuzzWrongUnlockAt = undefined;
        kd.buzzOpen = false;
        this.setGraphicsOnAir(true, "auto");
        pauseTimer(kd.timer, now);
        this.cue("1_KhoiDong/bell_ring");
        break;
      }
      case "vcnv": {
        const v = st.vcnv;
        if (
          !v ||
          v.phase === "done" ||
          v.solvedBy != null ||
          st.roundStatus?.vcnv === "done" ||
          st.summaryState?.active
        ) {
          return fail("Phần thi Vượt Chướng Ngại Vật đã kết thúc");
        }
        if (!v.gridRevealed) {
          return fail("Chưa mở bảng hàng ngang — chưa thể bấm chuông CNV");
        }
        if (st.graphicsOnAir === false && v.currentRow < 0 && v.openedCount === 0 && !v.centerOpened) {
          return fail("Đồ họa VCNV đang ẩn — chưa thể bấm chuông CNV");
        }
        if (v.eliminatedSeats.includes(seatId)) return fail("Bạn đã bị loại khỏi lượt đoán CNV");
        if (v.bells.some((b) => b.seat === seatId)) return fail("Bạn đã bấm chuông");
        v.bells.push({ seat: seatId, before: !v.answersRevealed, atMs: now, at: now } as any);
        if (v.timer?.startedAt != null) {
          pauseTimer(v.timer, now);
        }
        this.cue("2_VuotChuongNgaiVat/bell_ring");
        break;
      }
      case "veDich": {
        const vd = st.veDich;
        if (!vd || vd.phase !== "stealing" || !vd.steal || !vd.steal.open) return fail("Chưa mở cướp điểm");
        if (seatId === this.vdSeat(vd)) return fail("Bạn là người đang thi");
        if (vd.steal.buzzedSeat != null) return fail("Đã có người cướp");
        vd.steal.buzzedSeat = seatId;
        vd.steal.buzzHoldUntil = now + 2000 + Math.floor(Math.random() * 1001);
        vd.steal.open = false;
        this.setGraphicsOnAir(true, "auto");
        pauseTimer(vd.steal.timer, now);
        this.cue("4_VeDich/bell_ring");
        break;
      }
      case "cauHoiPhu": {
        const cp = st.cauHoiPhu;
        if (!cp) return fail("Chưa mở Câu hỏi phụ");
        if (cp.phase === "drawLots" && cp.drawLots) {
          const dl = cp.drawLots;
          if (dl.phase !== "waitingBell" || !dl.bellOpen) return fail("Chưa nhấn Bắt đầu bấm chuông bốc thăm");
          if (!cp.tied.includes(seatId)) return fail("Bạn không thuộc nhóm bốc thăm");
          if (dl.buzzOrder.includes(seatId)) return fail("Bạn đã bấm chuông xếp thứ tự rồi");
          dl.buzzOrder.push(seatId);
          this.setGraphicsOnAir(true, "auto");
          this.cue("5_CauHoiPhu/bell_ring");
          if (dl.buzzOrder.length >= cp.tied.length) {
            dl.bellOpen = false;
            dl.phase = "picking";
            dl.currentPickerIdx = 0;
            dl.pickedStartedAt = now;
          }
          break;
        }
        if (cp.phase !== "question" || !cp.buzzOpen) return fail("Chuông chưa mở");
        if (!cp.tied.includes(seatId)) return fail("Bạn không thuộc nhóm đồng hạng");
        if (cp.buzzedThisQuestion.includes(seatId)) return fail("Bạn đã bấm câu này");
        if (cp.buzzedSeat != null) return fail("Đã có người bấm");
        cp.buzzedSeat = seatId;
        cp.buzzedAt = now;
        cp.buzzHoldUntil = now + 550;
        cp.buzzedThisQuestion.push(seatId);
        cp.buzzOpen = false;
        this.setGraphicsOnAir(true, "auto");
        pauseTimer(cp.timer, now);
        this.cue("5_CauHoiPhu/bell_ring");
        break;
      }
      default:
        return fail("Không thể bấm chuông lúc này");
    }
    // Release any manual camera override immediately on valid player buzz so Auto-Director cuts straight to the buzzer winner
    st.studioCameraManual = false;
    st.studioCamera = undefined;
    this.touch(now);
    return OK;
  }

  /** Contestant (or Host fallback) picks a draw-lots card in buzzer order */
  playerPickChpDraw(seatId: number, cardId: number | undefined, now: number): ActionResult {
    const st = this.state;
    if (st.stage !== "playing" || st.currentRound !== "cauHoiPhu" || !st.cauHoiPhu?.drawLots) {
      return fail("Không ở lượt bốc thăm Câu hỏi phụ");
    }
    const cp = st.cauHoiPhu;
    const dl = cp.drawLots!;
    if (cp.phase !== "drawLots" || dl.phase !== "picking") {
      return fail("Chưa đến bước chọn lá thăm");
    }
    const expectedSeat = dl.buzzOrder[dl.currentPickerIdx];
    if (expectedSeat == null) return fail("Tất cả thí sinh đã chọn lá thăm");
    if (seatId !== expectedSeat) return fail("Chưa đến lượt bốc thăm của bạn");
    const targetCard =
      cardId != null
        ? dl.cards.find((c) => c.id === cardId && c.pickedBySeat == null)
        : dl.cards.find((c) => c.pickedBySeat == null);
    if (!targetCard) return fail("Lá thăm không hợp lệ hoặc đã có người chọn");
    targetCard.pickedBySeat = seatId;
    targetCard.orderIndex = dl.currentPickerIdx + 1;
    dl.currentPickerIdx += 1;
    dl.pickedStartedAt = now;
    this.touch(now);
    return OK;
  }

  /** Text answer (VCNV rows, Tăng Tốc). Records last 2 answers + full attempt history. */
  playerAnswer(seatId: number, text: string, now: number): ActionResult {
    const st = this.state;
    const clean = String(text ?? "").slice(0, 120);
    if (!this.seat(seatId)?.name) return fail("Ghế trống");
    const SUBMIT_GRACE_MS = 450;
    const withinSubmitGrace = (t: TimerState) => {
      if (timerRunning(t)) {
        const rawRem = t.remainingMs - Math.max(0, now - (t.startedAt ?? now));
        return rawRem > -SUBMIT_GRACE_MS;
      }
      return Boolean(t.remainingMs <= 0 && t.finishedAt != null && now - t.finishedAt <= SUBMIT_GRACE_MS);
    };
    if (st.currentRound === "vcnv" && st.vcnv) {
      const v = st.vcnv;
      if (v.currentRow < 0 || v.currentRow > 4) return fail("Chưa mở hàng ngang / ô trung tâm");
      if (v.eliminatedSeats.includes(seatId) || v.bells.some((b) => b.seat === seatId)) {
        return fail("Bạn đã bấm chuông CNV hoặc đã bị loại");
      }
      if (!withinSubmitGrace(v.timer)) return fail("Hết giờ nhập đáp án");
      const elapsed = Math.min(v.timer.totalMs, Math.max(0, Math.round(v.timer.totalMs - timerRemaining(v.timer, now))));
      const prev = v.answers[seatId];
      const history = prev?.history ? [...prev.history] : [];
      history.push({ answer: clean, ms: elapsed });
      v.answers[seatId] = {
        text: clean,
        at: now,
        ms: elapsed,
        previousText: prev?.text,
        previousMs: prev?.ms,
        history,
      };
      this.touch(now);
      return OK;
    }
    if (st.currentRound === "tangToc" && st.tangToc) {
      const tt = st.tangToc;
      if (tt.phase !== "question") return fail("Chưa mở câu hỏi");
      if (!withinSubmitGrace(tt.timer)) return fail("Hết giờ nhập đáp án");
      const elapsed = Math.min(tt.timer.totalMs, Math.max(0, Math.round(tt.timer.totalMs - timerRemaining(tt.timer, now))));
      const prev = tt.submissions[seatId];
      const history = prev?.history ? [...prev.history] : [];
      history.push({ answer: clean, ms: elapsed });
      tt.submissions[seatId] = {
        answer: clean,
        ms: elapsed,
        previousAnswer: prev?.answer,
        previousMs: prev?.ms,
        history,
      };
      this.touch(now);
      return OK;
    }
    return fail("Không thể gửi đáp án lúc này");
  }

  playerPickPackage(seatId: number, points: number[], now: number): ActionResult {
    return fail("Thí sinh không được xác nhận gói trực tiếp trên thiết bị. Quản trò / MC sẽ xác nhận gói câu hỏi trên bàn điều khiển.");
  }

  setQuestionSet(newSet: OlympiaQuestionSet): void {
    this.config.questionSet = newSet;
    const qs = newSet;
    const st = this.state;
    // Update VCNV if round exists
    if (st.vcnv) {
      st.vcnv.keyword = qs.vcnv.answer;
      st.vcnv.keywordLength = cleanVcnvWord(qs.vcnv.answer || "").length;
      st.vcnv.mysteryImage = qs.vcnv.mysteryImage;
      st.vcnv.centerQuestion = qs.vcnv.centerQuestion;
      st.vcnv.rows.forEach((r, i) => {
        if (!r.opened) {
          const rowAns = qs.vcnv.rows[i]?.answer ?? r.answer;
          r.hint = qs.vcnv.rows[i]?.hint ?? r.hint;
          r.answer = rowAns;
          r.explanation = qs.vcnv.rows[i]?.explanation ?? r.explanation;
          r.letterCount = qs.vcnv.rows[i]?.letterCount || cleanVcnvWord(rowAns).length || r.letterCount;
        }
      });
    }
    // Update Tang Toc questions if round exists
    if (st.tangToc) {
      st.tangToc.questions = resolveTangTocDeckForRuleset(qs, st.rulesetId);
      st.tangToc.backupQuestions =
        qs.tangTocBackup && qs.tangTocBackup.length > 0
          ? qs.tangTocBackup
          : qs.tangToc.slice(4, 8);
    }
    this.touch(Date.now());
  }

  // ── views ──
  private _cachedViews: {
    version: number;
    now: number;
    host?: OlympiaState;
    display?: OlympiaState;
    player: Record<number, OlympiaState>;
  } = {
    version: -1,
    now: 0,
    player: {},
  };

  /** Redacted snapshot for a given audience. */
  view(role: "host" | "display" | "player", seatId?: number): OlympiaState {
    const now = Date.now();
    if (this._cachedViews.version === this.state.version && Math.abs(now - this._cachedViews.now) < 150) {
      if (role === "host" && this._cachedViews.host) return this._cachedViews.host;
      if (role === "display" && this._cachedViews.display) return this._cachedViews.display;
      if (role === "player" && seatId != null && this._cachedViews.player[seatId]) {
        return this._cachedViews.player[seatId];
      }
    } else {
      this._cachedViews = {
        version: this.state.version,
        now,
        player: {},
      };
    }

    const s: OlympiaState = JSON.parse(JSON.stringify(this.state));
    s.now = now;
    if (s.vcnv) {
      s.vcnv.keywordLength = s.vcnv.keywordLength || cleanVcnvWord(this.state.vcnv?.keyword || s.vcnv.keyword || "").length;
      s.vcnv.rows.forEach((r, i) => {
        if (!r.letterCount) {
          const origAns = this.state.vcnv?.rows[i]?.answer || r.answer || "";
          r.letterCount = cleanVcnvWord(origAns).length;
        }
      });
    }
    if (role === "host") {
      this._cachedViews.host = s;
      return s;
    }

    const keepSelf = <T,>(rec: Record<number, T>): Record<number, T> => {
      if (role !== "player" || seatId == null) return {};
      return rec[seatId] ? { [seatId]: rec[seatId] } : {};
    };

    if (role === "player") {
      s.pendingCnvWin = null;
      s.ttsCommand = null;
    }

    if (s.khoiDong) {
      delete s.khoiDong.seatQueues;
      delete s.khoiDong.sharedQueue;
      delete (s.khoiDong as { usedKeys?: unknown }).usedKeys;
      if (s.khoiDong.current && s.khoiDong.phase !== "result" && s.khoiDong.lastVerdict == null) {
        delete (s.khoiDong.current as { a?: string }).a;
        delete (s.khoiDong.current as { acceptedAnswers?: string[] }).acceptedAnswers;
        if (role === "player") {
          delete (s.khoiDong.current as { explanation?: string }).explanation;
          delete (s.khoiDong.current as { hint?: string }).hint;
        }
      }
    }
    if (s.vcnv) {
      if (s.vcnv.phase === "selecting") {
        s.vcnv.rows.forEach((r, i) => {
          if (s.vcnv!.currentRow === i) {
            r.hint = "";
          }
        });
        if (s.vcnv.currentRow === 4 && s.vcnv.centerQuestion) {
          s.vcnv.centerQuestion = { ...s.vcnv.centerQuestion, q: "" };
        }
      }
      s.vcnv.rows.forEach((r, i) => {
        if (!r.opened && !(s.vcnv!.answersRevealed && s.vcnv!.currentRow === i)) {
          r.answer = "";
          delete (r as { acceptedAnswers?: string[] }).acceptedAnswers;
          if (role === "player") {
            delete (r as { explanation?: string }).explanation;
          }
        }
      });
      if (Array.isArray(s.vcnv.pieceDescriptions)) {
        s.vcnv.pieceDescriptions = s.vcnv.pieceDescriptions.map((desc, idx) =>
          s.vcnv!.piecesRevealed?.[idx] || s.vcnv!.solvedBy != null || s.vcnv!.phase === "done"
            ? desc
            : ""
        );
      }
      if (s.vcnv.solvedBy == null && s.vcnv.phase !== "done") s.vcnv.keyword = s.vcnv.keyword.replace(/[^\s]/g, "•");
      if (!s.vcnv.answersRevealed) {
        if (role === "display") {
          const redacted: Record<number, any> = {};
          for (const [sId, ans] of Object.entries(s.vcnv.answers)) {
            if (ans && ans.text && ans.text.trim()) {
              redacted[Number(sId)] = {
                ...ans,
                text: "•",
              };
            }
          }
          s.vcnv.answers = redacted;
        } else {
          s.vcnv.answers = keepSelf(s.vcnv.answers);
        }
      }
      if (s.vcnv.centerQuestion) {
        if (s.vcnv.currentRow === 4 || s.vcnv.centerOpened || s.vcnv.solvedBy != null || s.vcnv.phase === "done") {
          const centerRevealed =
            s.vcnv.solvedBy != null ||
            s.vcnv.phase === "done" ||
            Boolean(s.vcnv.piecesRevealed?.[4]) ||
            Boolean(s.vcnv.revealedCorrectAnswer) ||
            Boolean(role === "display" && s.vcnv.answersRevealed && s.vcnv.currentRow === 4);
          s.vcnv.centerQuestion = {
            ...s.vcnv.centerQuestion,
            a: centerRevealed ? s.vcnv.centerQuestion.a : "",
            ...(centerRevealed ? {} : { acceptedAnswers: undefined }),
            ...(role === "player" && !centerRevealed ? { explanation: undefined, hint: undefined } : {}),
          };
          if (!centerRevealed) {
            delete (s.vcnv.centerQuestion as { acceptedAnswers?: string[] }).acceptedAnswers;
          }
          if (role === "player" && !centerRevealed) {
            delete (s.vcnv.centerQuestion as { explanation?: string }).explanation;
            delete (s.vcnv.centerQuestion as { hint?: string }).hint;
          }
        } else {
          delete s.vcnv.centerQuestion;
        }
      }
    }
    if (s.tangToc) {
      const ttAnswerRevealed = Boolean(s.tangToc.revealedCorrectAnswer || s.tangToc.phase === "graded");
      if (role === "player" ? !ttAnswerRevealed : (s.tangToc.phase === "idle" || s.tangToc.phase === "question" || s.tangToc.phase === "waitingAnswer")) {
        delete (s.tangToc as { correctAnswer?: string }).correctAnswer;
      }
      delete (s.tangToc as { backupQuestions?: unknown }).backupQuestions;
      s.tangToc.questions = s.tangToc.questions.map((q, i) => {
        const revealed =
          i === s.tangToc!.qIdx &&
          (role === "player"
            ? ttAnswerRevealed
            : s.tangToc!.phase !== "idle" && s.tangToc!.phase !== "question" && s.tangToc!.phase !== "waitingAnswer");
        const shown = i === s.tangToc!.qIdx && s.tangToc!.phase !== "idle";
        const mapped = {
          ...q,
          answer: revealed ? q.answer : "",
          acceptedAnswers: revealed ? q.acceptedAnswers : undefined,
          answerImage: revealed ? q.answerImage : undefined,
          // media only for the current question once it is shown
          media: shown ? q.media : undefined,
          media30s: shown ? q.media30s : undefined,
          media40s: shown ? q.media40s : undefined,
          clueImages: shown ? q.clueImages : undefined,
          q: shown ? q.q : undefined,
        };
        if (!revealed) {
          delete (mapped as { acceptedAnswers?: string[] }).acceptedAnswers;
        }
        if (role === "player" && !revealed) {
          delete (mapped as { explanation?: string }).explanation;
        }
        return mapped;
      });
      if (s.tangToc.phase === "question" || s.tangToc.phase === "idle") {
        if (role === "display") {
          const redacted: Record<number, any> = {};
          for (const [sId, sub] of Object.entries(s.tangToc.submissions)) {
            if (sub && sub.answer && sub.answer.trim()) {
              redacted[Number(sId)] = { ...sub, answer: "•" };
            }
          }
          s.tangToc.submissions = redacted;
        } else {
          s.tangToc.submissions = keepSelf(s.tangToc.submissions);
        }
      }
    }
    if (s.veDich) {
      const vd = s.veDich;
      const isFinalSettledResult =
        vd.phase === "result" && vd.lastVerdict != null && vd.lastVerdict !== "wrong";
      const showAns = isFinalSettledResult && role !== "display";
      delete (s.veDich as any).usedKeys;
      delete (s.veDich as any).lastGradeUndo;
      if (isFinalSettledResult && role === "display" && this.state.veDich?.current?.q?.a) {
        vd.ttsAnswer = this.state.veDich.current.q.a;
      } else {
        delete vd.ttsAnswer;
      }
      // Strip unrevealed questions completely from packages so browser/player cannot cache or leak them
      Object.values(vd.packages).forEach((pkg) =>
        pkg.forEach((p) => {
          p.q = {
            q: "",
            a: "",
            points: p.points,
            used: p.q?.used,
          } as any;
        })
      );
      if (vd.current) {
        const real = this.state.veDich?.current;
        vd.current = {
          points: real?.points ?? vd.current.points,
          q: {
            ...vd.current.q,
            q: real?.q?.q || "",
            a: showAns ? (real?.q?.a || "") : "",
            acceptedAnswers: showAns ? real?.q?.acceptedAnswers : undefined,
            media: real?.q?.media,
            mediaType: real?.q?.mediaType,
            subject: real?.q?.subject,
            kdZone: real?.q?.kdZone,
            vdZone: real?.q?.vdZone,
          },
        };
        if (!showAns) {
          delete (vd.current.q as { acceptedAnswers?: string[] }).acceptedAnswers;
        }
        if (role === "display" || (role === "player" && !isFinalSettledResult)) {
          delete (vd.current.q as { explanation?: string }).explanation;
          delete (vd.current.q as { hint?: string }).hint;
        }
      }
    }
    if (s.cauHoiPhu) {
      const cp = s.cauHoiPhu;
      if (cp.drawLots && cp.drawLots.phase !== "revealed") {
        cp.drawLots.cards = cp.drawLots.cards.map((c) => ({
          ...c,
          outcome: c.revealed ? c.outcome : "hidden",
        }));
      }
      cp.questions = cp.questions.map((q, i) => {
        if (i === cp.qIdx && cp.phase !== "idle") {
          const revealed = cp.phase === "result";
          const mapped: QA = {
            ...q,
            a: revealed ? q.a : "",
            acceptedAnswers: revealed ? q.acceptedAnswers : undefined,
          };
          if (!revealed) {
            delete (mapped as { acceptedAnswers?: string[] }).acceptedAnswers;
          }
          if (role === "display" || (role === "player" && !revealed)) {
            delete (mapped as { explanation?: string }).explanation;
            delete (mapped as { hint?: string }).hint;
          }
          return mapped;
        }
        return { q: "", a: "" };
      });
    }

    // Ensure non-host roles (display & players) NEVER receive answers in transcript for any round other than Khởi Động
    if (s.transcript) {
      s.transcript = s.transcript.map((entry) => {
        if (entry.round !== "khoiDong" && entry.correctAnswer) {
          const { correctAnswer, ...rest } = entry;
          return rest;
        }
        return entry;
      });
    }

    if (role === "display") {
      this._cachedViews.display = s;
    } else if (role === "player" && seatId != null) {
      this._cachedViews.player[seatId] = s;
    }

    return s;
  }

  /** Public display view (alias for view("display")) */
  getPublicState(): OlympiaState {
    return this.view("display");
  }
}
