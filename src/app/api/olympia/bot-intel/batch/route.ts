import { NextRequest, NextResponse } from "next/server";
import {
  classifyQuestionEntityType,
  estimateQuestionDifficulty,
  isCandidateCompatibleWithEntity,
  type OlympiaRoundKey,
  type QuestionDifficultyTier,
  type QuestionEntityType,
} from "@/lib/olympia/bot-engine";
import {
  buildSeatIntelCacheKey,
  hasForbiddenSecretKeys,
  sanitizeBlindBotIntelPayload,
  type BlindBotIntelRequest,
  type BlindBotIntelResult,
} from "@/lib/olympia/bot-intel-client";
import { cleanVcnvWord, normalizeAnswer } from "@/lib/olympia/engine";
import {
  buildBotMemoryPerception,
  buildSeatSystemInstruction,
  isOpenEndedExplanationQuestion,
  isSurrenderOrExcuseAnswer,
  normalizeBotSkillLevel,
  resolveBotLlmTiering,
} from "@/lib/olympia/bot-cognitive-tiering";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BatchItem {
  questionText: string;
  subject?: string;
  round?: string;
  points?: number;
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

const EXCUSE_PHRASE_RE =
  /^(?:(?:em|tôi|mình)\s+)?(?:không biết|chưa rõ|chưa biết|bỏ qua|câu này.*bỏ qua|xin bỏ qua|chịu|quên|không nhớ|không chắc|chưa nhớ|nhường)/i;

function itemKey(item: BatchItem): string {
  const q = item.questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${item.round ?? ""}:${item.points ?? ""}:${q}`;
}

function buildBlindBatchFallbackEntry(
  req: BlindBotIntelRequest,
  entityType: QuestionEntityType,
  reason: string
): BlindBotIntelResult {
  const diff = estimateQuestionDifficulty({
    questionText: req.questionText,
    round: req.round as OlympiaRoundKey | undefined,
    points: req.points,
  });
  return {
    entityType,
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

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ fallback: true, error: "Invalid JSON" }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json(
      { fallback: true, error: "Request body must be a JSON object", results: {} },
      { status: 400 }
    );
  }

  // Hard boundary: recursively reject ANY secret/answer field across top-level body, items[], requests[], and nested objects
  if (hasForbiddenSecretKeys(rawBody)) {
    return NextResponse.json(
      {
        fallback: true,
        error: "Secret answer fields are forbidden in Host Question Analyst",
        results: {},
      },
      { status: 400 }
    );
  }

  const bodyObj = rawBody as {
    items?: Array<BatchItem & Record<string, unknown>>;
    requests?: Array<Record<string, unknown>>;
  };

  // Mode A: Per-podium blind batch requests
  if (Array.isArray(bodyObj.requests)) {
    const requests = bodyObj.requests
      .map((r) => {
        const s = sanitizeBlindBotIntelPayload(r);
        const subj = s.visibleSubject ?? s.subject ?? undefined;
        const entityType = VALID_ENTITY_TYPES.has(s.entityType as QuestionEntityType)
          ? (s.entityType as QuestionEntityType)
          : classifyQuestionEntityType(s.questionText, subj);
        return { ...s, entityType };
      })
      .filter((r) => r.questionText.length >= 4)
      .slice(0, 16);

    if (requests.length === 0) {
      return NextResponse.json({ results: {} }, { status: 200 });
    }

    const resolvedApiKey = (process.env.GEMINI_API_KEY || "").trim();
    const resolvedOpenAiKey = (process.env.OPENAI_API_KEY || "").trim();
    if (!resolvedApiKey && !resolvedOpenAiKey) {
      const results: Record<string, BlindBotIntelResult> = {};
      for (const r of requests) {
        results[buildSeatIntelCacheKey(r)] = buildBlindBatchFallbackEntry(
          r,
          r.entityType ?? "general",
          "no_api_key"
        );
      }
      return NextResponse.json({ fallback: true, reason: "no_api_key", results }, { status: 200 });
    }

    const results: Record<string, BlindBotIntelResult> = {};
    await Promise.all(
      requests.map(async (r) => {
        const key = buildSeatIntelCacheKey(r);
        const entityType = r.entityType ?? "general";
        const seatIdx = typeof r.seatId === "number" ? Math.max(0, r.seatId) : 0;
        const botTier = r.persona?.tier ?? r.tier ?? "tuan";
        const playstyle = String(r.persona?.playstyle ?? r.playstyle ?? "toan_dien");
        const knowledge = r.persona?.knowledge ?? r.knowledge ?? 55;
        const mood = r.mood ?? "calm";
        const combinedForbidden = Array.from(
          new Set([...(r.forbiddenAnswers ?? []), ...(r.forbiddenGuesses ?? [])])
        );
        const forbiddenNorm = new Set(
          combinedForbidden.map((x) => normalizeAnswer(x)).filter(Boolean)
        );
        const mismatchedPriorNorm = new Set(
          (r.priorRoundEntities ?? [])
            .filter((e) => e.entityType !== entityType)
            .map((e) => normalizeAnswer(e.text))
            .filter(Boolean)
        );

        const localDiff = estimateQuestionDifficulty({
          questionText: r.questionText,
          round: r.round as OlympiaRoundKey | undefined,
          points: r.points,
        });
        const botLevel = normalizeBotSkillLevel(knowledge);
        const tiering = resolveBotLlmTiering(botLevel, localDiff.tier, {
          tier: botTier,
          mood,
          isSkimmingRush: r.isSkimmingRush,
          round: r.round ? String(r.round) : undefined,
        });
        const perception = buildBotMemoryPerception({
          questionText: r.questionText,
          botLevel,
          tier: botTier,
          seatId: seatIdx,
          domain: r.domain ?? r.visibleSubject ?? r.subject,
          playstyle,
          mood,
          seedKey: `${seatIdx}|${botTier}|${r.round || "chung"}`,
        });
        const seatSystemLine = buildSeatSystemInstruction({
          seatId: seatIdx,
          tier: botTier,
          playstyle,
          knowledge,
          mood,
          isWeakDomain: perception.isWeakDomain,
          isStrongDomain: perception.isStrongDomain,
          isSkimmingRush: r.isSkimmingRush,
        });
        const batchPassRule =
          r.round === "veDich"
            ? "Ở Về Đích, chủ động đưa ra đáp án tốt nhất nếu có suy luận (shouldPass: false); chỉ đặt candidateAnswer: null, shouldPass: true khi hoàn toàn không biết."
            : "Ở Khởi Động, hãy trả lời ngay mọi câu kiến thức phổ thông nhận ra được (shouldPass: false, confidence >= 0.50); chỉ đặt candidateAnswer: null, shouldPass: true khi thực sự không biết câu khó.";
        const prompt = `${seatSystemLine}
Mù đáp án tuyệt đối. Vòng: ${r.round || "chung"} | Điểm: ${r.points ?? "?"} | Loại thực thể bắt buộc: "${entityType}".
Câu hỏi: "${perception.perceivedText}"
Trả về JSON: {"tier":"trivial|easy|medium|hard|extreme","entityType":"${entityType}","candidateAnswer":string|null,"wrongGuesses":string[],"confidence":number,"shouldPass":boolean}. ${batchPassRule}`;

        try {
          const callGeminiModel = async (modelName: string) => {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${resolvedApiKey}`;
            const genConfig: Record<string, unknown> = {
              temperature: tiering.temperature,
              topP: tiering.topP,
              maxOutputTokens: tiering.maxOutputTokens,
              responseMimeType: "application/json",
            };
            if (modelName.startsWith("gemini-2.5")) {
              genConfig.thinkingConfig = { thinkingBudget: tiering.thinkingBudget };
            }
            return fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: AbortSignal.timeout(3400),
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: genConfig,
              }),
            });
          };

          let rawText = "";
          if (resolvedApiKey) {
            let response = await callGeminiModel(tiering.model);
            if (!response.ok && tiering.model !== tiering.fallbackModel) {
              response = await callGeminiModel(tiering.fallbackModel);
            }
            if (response.ok) {
              const data = await response.json();
              rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
            }
          }
          if (!rawText && resolvedOpenAiKey) {
            const oaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${resolvedOpenAiKey}`,
              },
              signal: AbortSignal.timeout(2600),
              body: JSON.stringify({
                model: "gpt-4o-mini",
                temperature: Math.min(1.4, tiering.temperature),
                max_tokens: tiering.maxOutputTokens,
                response_format: { type: "json_object" },
                messages: [{ role: "user", content: prompt }],
              }),
            });
            if (oaiRes.ok) {
              const oaiData = await oaiRes.json();
              rawText = oaiData?.choices?.[0]?.message?.content ?? "";
            }
          }
          if (!rawText) {
            results[key] = buildBlindBatchFallbackEntry(r, entityType, "llm_unavailable");
            return;
          }
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (!jsonMatch) {
            results[key] = buildBlindBatchFallbackEntry(r, entityType, "parse_error");
            return;
          }
          const parsed = JSON.parse(jsonMatch[0]) as {
            tier?: string;
            candidateAnswer?: unknown;
            wrongGuesses?: unknown;
            confidence?: unknown;
            shouldPass?: unknown;
          };
          const tier: QuestionDifficultyTier = VALID_TIERS.has(parsed.tier as QuestionDifficultyTier)
            ? (parsed.tier as QuestionDifficultyTier)
            : "medium";
          const maxCandLen = isOpenEndedExplanationQuestion(r.questionText, r.round) ? 180 : 60;
          const isClean = (c: string) => {
            if (!c || c.length > maxCandLen || EXCUSE_PHRASE_RE.test(c) || isSurrenderOrExcuseAnswer(c)) return false;
            const n = normalizeAnswer(c);
            if (!n || forbiddenNorm.has(n) || mismatchedPriorNorm.has(n)) return false;
            if (
              r.round === "vcnv" &&
              typeof r.vcnvTargetLength === "number" &&
              r.vcnvTargetLength > 0
            ) {
              const diffLen = Math.abs(cleanVcnvWord(c).length - r.vcnvTargetLength);
              if (diffLen > 2) return false;
            }
            return isCandidateCompatibleWithEntity(entityType, c);
          };
          let candidateAnswer: string | null =
            typeof parsed.candidateAnswer === "string" && parsed.candidateAnswer.trim()
              ? parsed.candidateAnswer.trim()
              : null;
          let shouldPass = Boolean(parsed.shouldPass);
          if (candidateAnswer && !isClean(candidateAnswer)) {
            candidateAnswer = null;
            shouldPass = true;
          }
          if (!candidateAnswer) shouldPass = true;
          const wrongGuesses = Array.isArray(parsed.wrongGuesses)
            ? parsed.wrongGuesses
                .map((x) => String(x ?? "").trim())
                .filter(isClean)
                .slice(0, 4)
            : [];
          const confidence =
            typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
              ? Math.max(0, Math.min(1, parsed.confidence))
              : candidateAnswer
              ? 0.65
              : 0.2;
          results[key] = {
            entityType,
            candidateAnswer,
            wrongGuesses,
            confidence: shouldPass && !candidateAnswer ? Math.min(confidence, 0.35) : confidence,
            shouldPass,
            tier,
            source: "gemini",
          };
        } catch {
          results[key] = buildBlindBatchFallbackEntry(r, entityType, "timeout_or_network");
        }
      })
    );
    return NextResponse.json({ results }, { status: 200 });
  }

  // Mode B: Legacy Host Question Analyst `{ items }` mode
  const rawItems = Array.isArray(bodyObj.items) ? bodyObj.items : [];
  const items = rawItems
    .map((it) => ({
      questionText: String(it?.questionText ?? "").trim(),
      subject: it?.subject ? String(it.subject) : undefined,
      round: it?.round ? String(it.round) : undefined,
      points: typeof it?.points === "number" ? it.points : undefined,
    }))
    .filter((it) => it.questionText.length >= 6)
    .slice(0, 24);

  if (items.length === 0) {
    return NextResponse.json({ results: {} }, { status: 200 });
  }

  const resolvedApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!resolvedApiKey) {
    return NextResponse.json({ fallback: true, reason: "no_api_key", results: {} }, { status: 200 });
  }

  const numbered = items
    .map(
      (it, idx) =>
        `${idx + 1}. [vòng:${it.round || "chung"}|điểm:${it.points ?? "?"}|môn:${it.subject || "?"}] ${it.questionText}`
    )
    .join("\n");

  const prompt = `Bạn là chuyên gia phân tích độ khó đề thi và biên tập dẫn dắt MC Đường lên đỉnh Olympia (VTV3).
Phân tích danh sách ${items.length} câu hỏi sau (tuyệt đối KHÔNG sinh đáp án thí sinh hay đáp án đúng):
${numbered}

Trả về DUY NHẤT 1 JSON object có key "items" là mảng đúng ${items.length} phần tử theo đúng thứ tự:
{
  "items": [
    { "idx": 1, "tier": "trivial" | "easy" | "medium" | "hard" | "extreme", "banterHook": { "ask": "...", "topicNoun": "..." } | null }
  ]
}

Quy tắc:
1. "trivial": kiến thức phổ thông cơ bản/tính nhẩm/biểu đồ cơ bản (95-99% học sinh biết). "easy": 1 dữ kiện ngắn SGK. "medium": chuẩn Olympia. "hard": suy luận nhiều bước/30đ. "extreme": rất khó/40đ.
2. "banterHook": nếu câu hỏi (đặc biệt ở tangToc, veDich, cauHoiPhu) có một chi tiết đời thường gần gũi (chơi bi, nấu ăn, nghe nhạc, đi tàu, bóng đá, đọc truyện, cà phê, du lịch, v.v.), trả về { "ask": "câu hỏi vui ngắn của MC hỏi các thí sinh (<= 18 từ)", "topicNoun": "cụm 2-4 từ (vd: chơi bi)" }; nếu câu hỏi thuần học thuật khô khan, đặt null.`;

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${resolvedApiKey}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: Math.min(2048, 120 * items.length + 120),
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      return NextResponse.json({ fallback: true, reason: `http_${response.status}`, results: {} }, { status: 200 });
    }

    const data = await response.json();
    const rawText: string = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ fallback: true, reason: "parse_error", results: {} }, { status: 200 });
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      items?: Array<{
        idx?: number;
        tier?: string;
        banterHook?: { ask?: unknown; topicNoun?: unknown } | null;
      }>;
    };
    const results: Record<
      string,
      {
        tier: QuestionDifficultyTier;
        entityType: QuestionEntityType;
        banterHook?: { ask: string; topicNoun: string } | null;
      }
    > = {};
    const outArr = Array.isArray(parsed?.items) ? parsed.items : [];
    for (let i = 0; i < items.length; i++) {
      const match = outArr.find((x) => x.idx === i + 1) ?? outArr[i];
      if (!match) continue;
      const tier: QuestionDifficultyTier = VALID_TIERS.has(match.tier as QuestionDifficultyTier)
        ? (match.tier as QuestionDifficultyTier)
        : "medium";
      const entityType = classifyQuestionEntityType(items[i].questionText, items[i].subject);
      const rawHook = match.banterHook;
      const banterHook =
        rawHook &&
        typeof rawHook.ask === "string" &&
        rawHook.ask.trim().length >= 8 &&
        typeof rawHook.topicNoun === "string" &&
        rawHook.topicNoun.trim().length >= 2
          ? { ask: rawHook.ask.trim().slice(0, 140), topicNoun: rawHook.topicNoun.trim().slice(0, 40) }
          : null;
      results[itemKey(items[i])] = { tier, entityType, banterHook };
    }
    return NextResponse.json({ results }, { status: 200 });
  } catch {
    return NextResponse.json({ fallback: true, reason: "timeout_or_network", results: {} }, { status: 200 });
  }
}
