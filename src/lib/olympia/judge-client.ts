import { isBlindAnswerCorrect } from "./bot-engine";
import { isSurrenderOrExcuseAnswer } from "./bot-cognitive-tiering";

export type ClientJudgeMatchTier = "tuan" | "thang" | "quy" | "chung_ket_nam";

export interface ClientJudgeResult {
  isCorrect: boolean;
  reason: string;
  matchTier: ClientJudgeMatchTier;
  source: "fast_path" | "ai_judge" | "fallback";
}

export interface JudgeAnswerRequest {
  questionText: string;
  officialAnswer: string;
  acceptedAnswers?: string[];
  contestantAnswer: string;
  round?: string;
  matchTier?: ClientJudgeMatchTier;
}

const VALID_MATCH_TIERS = new Set<ClientJudgeMatchTier>(["tuan", "thang", "quy", "chung_ket_nam"]);

export function normalizeJudgeMatchTier(raw?: string | null): ClientJudgeMatchTier {
  const s = String(raw ?? "").trim().toLowerCase();
  if (VALID_MATCH_TIERS.has(s as ClientJudgeMatchTier)) return s as ClientJudgeMatchTier;
  if (s === "tap_su") return "tuan";
  return "tuan";
}

export function fastPathJudgeAnswer(req: JudgeAnswerRequest): ClientJudgeResult | null {
  const matchTier = normalizeJudgeMatchTier(req.matchTier);
  const spoken = String(req.contestantAnswer ?? "").trim();
  const official = String(req.officialAnswer ?? "").trim();

  if (!spoken || isSurrenderOrExcuseAnswer(spoken)) {
    return {
      isCorrect: false,
      reason: "Thí sinh bỏ qua hoặc chưa đưa ra phương án trả lời",
      matchTier,
      source: "fast_path",
    };
  }
  if (!official) {
    return {
      isCorrect: false,
      reason: "Chưa có đáp án chương trình để đối chiếu",
      matchTier,
      source: "fast_path",
    };
  }
  if (isBlindAnswerCorrect(spoken, official, req.acceptedAnswers)) {
    return {
      isCorrect: true,
      reason: "Khớp trực tiếp với đáp án chương trình",
      matchTier,
      source: "fast_path",
    };
  }
  return null;
}

export function inferMatchTierFromBotTiers(tiers: readonly string[]): ClientJudgeMatchTier {
  if (tiers.includes("chung_ket_nam")) return "chung_ket_nam";
  if (tiers.includes("quy")) return "quy";
  if (tiers.includes("thang")) return "thang";
  return "tuan";
}

/**
 * Isolated Auto-Judge client:
 * - 0ms fast-path for surrender/empty answers and direct normalized string matches.
 * - For non-exact / paraphrased / long Về Đích explanations, calls the strictly separate
 *   `/api/olympia/judge-answer` endpoint so AI Host evaluates semantic quality by match tier.
 */
export async function judgeContestantAnswer(opts: {
  questionText: string;
  officialAnswer: string;
  acceptedAnswers?: string[];
  contestantAnswer: string;
  round?: string;
  matchTier?: ClientJudgeMatchTier;
  enableSemanticAi?: boolean;
}): Promise<ClientJudgeResult> {
  const matchTier: ClientJudgeMatchTier = opts.matchTier ?? "tuan";
  const spoken = String(opts.contestantAnswer ?? "").trim();
  const official = String(opts.officialAnswer ?? "").trim();

  if (!spoken || isSurrenderOrExcuseAnswer(spoken)) {
    return {
      isCorrect: false,
      reason: "Thí sinh bỏ qua hoặc chưa có phương án",
      matchTier,
      source: "fast_path",
    };
  }
  if (!official) {
    return {
      isCorrect: false,
      reason: "Chưa có đáp án chương trình",
      matchTier,
      source: "fast_path",
    };
  }
  if (isBlindAnswerCorrect(spoken, official, opts.acceptedAnswers)) {
    return {
      isCorrect: true,
      reason: "Khớp trực tiếp đáp án chương trình",
      matchTier,
      source: "fast_path",
    };
  }

  // Only invoke semantic AI Judge when running in browser & semantic judging is enabled
  if (opts.enableSemanticAi === false || typeof window === "undefined") {
    return {
      isCorrect: false,
      reason: "Không khớp đáp án chương trình",
      matchTier,
      source: "fallback",
    };
  }

  try {
    const res = await fetch("/api/olympia/judge-answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(2400),
      body: JSON.stringify({
        questionText: opts.questionText,
        officialAnswer: official,
        acceptedAnswers: opts.acceptedAnswers,
        contestantAnswer: spoken,
        round: opts.round,
        matchTier,
      }),
    });
    if (!res.ok) {
      return {
        isCorrect: false,
        reason: "Không khớp đáp án chương trình",
        matchTier,
        source: "fallback",
      };
    }
    const data = (await res.json()) as Partial<ClientJudgeResult>;
    return {
      isCorrect: Boolean(data.isCorrect),
      reason:
        typeof data.reason === "string" && data.reason.trim()
          ? data.reason.trim()
          : Boolean(data.isCorrect)
          ? "Đúng bản chất câu hỏi"
          : "Chưa đúng đáp án chương trình",
      matchTier: (data.matchTier as ClientJudgeMatchTier) ?? matchTier,
      source: data.source === "ai_judge" ? "ai_judge" : "fallback",
    };
  } catch {
    return {
      isCorrect: false,
      reason: "Không khớp đáp án chương trình",
      matchTier,
      source: "fallback",
    };
  }
}
