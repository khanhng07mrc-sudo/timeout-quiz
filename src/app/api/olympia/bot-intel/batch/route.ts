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
import { loadServerMediaParts } from "@/lib/olympia/server-media-loader";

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

const MAX_SEAT_BATCH_CACHE = 400;
const seatBatchCache = new Map<string, BlindBotIntelResult>();

function writeSeatBatchCache(key: string, val: BlindBotIntelResult) {
  if (seatBatchCache.size >= MAX_SEAT_BATCH_CACHE) {
    const oldest = seatBatchCache.keys().next().value;
    if (oldest) seatBatchCache.delete(oldest);
  }
  seatBatchCache.set(key, val);
}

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
    const uncached: Array<typeof requests[number] & { cacheKey: string }> = [];
    for (const r of requests) {
      const cacheKey = buildSeatIntelCacheKey(r);
      const hit = seatBatchCache.get(cacheKey);
      if (hit) {
        results[cacheKey] = hit;
      } else {
        uncached.push({ ...r, cacheKey });
      }
    }

    // Group uncached podium requests sharing the exact same question + media checkpoint into ONE blind multi-seat Gemini call
    // to eliminate burst concurrency throttling (4x-16x fewer outbound requests).
    const questionGroups = new Map<string, Array<typeof uncached[number]>>();
    for (const r of uncached) {
      const cluesSig = (r.visualClueTexts ?? []).join("|").slice(0, 180);
      const qGroupKey = `${r.round ?? "chung"}::${r.points ?? 0}::${r.clueCheckpoint ?? "full"}::${r.mediaUrl ?? ""}::${cluesSig}::${normalizeAnswer(r.questionText)}`;
      const arr = questionGroups.get(qGroupKey) ?? [];
      arr.push(r);
      questionGroups.set(qGroupKey, arr);
    }

    for (const group of questionGroups.values()) {
      const rep = group[0];
      const localDiff = estimateQuestionDifficulty({
        questionText: rep.questionText,
        round: rep.round as OlympiaRoundKey | undefined,
        points: rep.points,
      });
      const isKhoiDong = rep.round === "khoiDong" || rep.round === "cauHoiPhu";

      const seatSpecs = group.map((r, idx) => {
        const seatIdx = typeof r.seatId === "number" ? Math.max(0, r.seatId) : idx;
        const botTier = r.persona?.tier ?? r.tier ?? "tuan";
        const playstyle = String(r.persona?.playstyle ?? r.playstyle ?? "toan_dien");
        const knowledge = r.persona?.knowledge ?? r.knowledge ?? 55;
        const mood = r.mood ?? "calm";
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
        const seatTag = `seat_${seatIdx}_${idx}`;
        return { r, seatIdx, seatTag, tiering, perception, seatSystemLine };
      });

      const fastestModel =
        seatSpecs.find((s) => s.tiering.model === "gemini-2.5-flash")?.tiering.model ??
        seatSpecs[0].tiering.model;
      const fallbackModel = isKhoiDong ? "gemini-2.5-flash-lite" : seatSpecs[0].tiering.fallbackModel;
      const groupThinkingBudget = isKhoiDong
        ? 0
        : Math.max(...seatSpecs.map((s) => s.tiering.thinkingBudget));
      const groupMaxTokens = Math.min(720, Math.max(220, seatSpecs.length * 145));
      const avgTemp =
        seatSpecs.reduce((acc, s) => acc + s.tiering.temperature, 0) / Math.max(1, seatSpecs.length);

      const batchPassRule =
        rep.round === "veDich"
          ? "Ở Về Đích, thí sinh chủ động đưa ra đáp án tốt nhất nếu có suy luận (shouldPass: false); chỉ đặt candidateAnswer: null, shouldPass: true khi hoàn toàn không biết."
          : "Ở Khởi Động và Tăng Tốc, thí sinh trả lời ngay mọi câu nhận ra được từ câu hỏi và dữ kiện hình ảnh/âm thanh/video đính kèm (shouldPass: false, confidence >= 0.50); chỉ đặt candidateAnswer: null, shouldPass: true khi thực sự không thể suy luận được hoặc chưa đủ dữ kiện. TUYỆT ĐỐI KHÔNG tự bịa đáp án giả như 'Hình 1', 'Hình 2', 'Phương án A'.";

      const visualCluesList = rep.visualClueTexts ?? [];
      const visualCluesBlock =
        visualCluesList.length > 0
          ? `\nDữ kiện hình ảnh / video quan sát được (${rep.clueCheckpoint ?? "full"}):\n- ${visualCluesList.join("\n- ")}`
          : "";
      const mediaParts = loadServerMediaParts({
        mediaUrl: rep.mediaUrl,
        inlineMediaDataUrl: rep.inlineMediaDataUrl,
        hasTextualVideoClues: visualCluesList.length > 0,
      });

      const seatsBlock = seatSpecs
        .map(
          (sp) =>
            `- "${sp.seatTag}": ${sp.seatSystemLine}${
              sp.perception.maskedCount > 0 ? ` | Trí nhớ thí sinh này nhìn thấy: "${sp.perception.perceivedText}"` : ""
            }`
        )
        .join("\n");

      const prompt = `Bạn là hệ thống mô phỏng độc lập từng thí sinh Olympia (MÙ ĐÁP ÁN TUYỆT ĐỐI).
Vòng: ${rep.round || "chung"} | Điểm: ${rep.points ?? "?"} | Loại thực thể bắt buộc: "${rep.entityType}".
Câu hỏi: "${rep.questionText}"${visualCluesBlock}

Danh sách các thí sinh cần trả lời ĐỘC LẬP (tuyệt đối giữ đúng năng lực, phong cách và tâm lý riêng của từng người):
${seatsBlock}

Trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{"tier":"trivial|easy|medium|hard|extreme","entityType":"${rep.entityType}","seats":{${seatSpecs
        .map(
          (sp) =>
            `"${sp.seatTag}":{"candidateAnswer":string|null,"wrongGuesses":string[],"confidence":number,"shouldPass":boolean}`
        )
        .join(",")}}}
${batchPassRule}`;

      try {
        const callGeminiModel = async (modelName: string, timeoutMs: number) => {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${resolvedApiKey}`;
          const genConfig: Record<string, unknown> = {
            temperature: Math.max(0.25, Math.min(1.1, avgTemp)),
            topP: 0.9,
            maxOutputTokens: groupMaxTokens,
            responseMimeType: "application/json",
          };
          if (modelName.startsWith("gemini-2.5")) {
            genConfig.thinkingConfig = {
              thinkingBudget:
                mediaParts.length > 0 ? Math.min(groupThinkingBudget, 128) : groupThinkingBudget,
            };
          }
          return fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(mediaParts.length > 0 ? Math.max(timeoutMs, 6400) : timeoutMs),
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }, ...mediaParts] }],
              generationConfig: genConfig,
            }),
          });
        };

        let rawText = "";
        if (resolvedApiKey) {
          for (const [mName, tMs] of [
            [fastestModel, 4800],
            [fallbackModel, 3600],
          ] as const) {
            if (!mName) continue;
            try {
              const response = await callGeminiModel(mName, tMs);
              if (response.ok) {
                const data = await response.json();
                const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
                if (txt) {
                  rawText = txt;
                  break;
                }
              }
            } catch {
              // Fall through to lite/OpenAI fallback
            }
          }
        }
        if (!rawText && resolvedOpenAiKey) {
          const oaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${resolvedOpenAiKey}`,
            },
            signal: AbortSignal.timeout(3400),
            body: JSON.stringify({
              model: "gpt-4o-mini",
              temperature: 0.4,
              max_tokens: groupMaxTokens,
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
          for (const sp of seatSpecs) {
            results[sp.r.cacheKey] = buildBlindBatchFallbackEntry(sp.r, sp.r.entityType, "llm_unavailable");
          }
          continue;
        }
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          for (const sp of seatSpecs) {
            results[sp.r.cacheKey] = buildBlindBatchFallbackEntry(sp.r, sp.r.entityType, "parse_error");
          }
          continue;
        }
        const parsed = JSON.parse(jsonMatch[0]) as {
          tier?: string;
          seats?: Record<
            string,
            {
              candidateAnswer?: unknown;
              wrongGuesses?: unknown;
              confidence?: unknown;
              shouldPass?: unknown;
            }
          >;
          candidateAnswer?: unknown;
          wrongGuesses?: unknown;
          confidence?: unknown;
          shouldPass?: unknown;
        };
        const tier: QuestionDifficultyTier = VALID_TIERS.has(parsed.tier as QuestionDifficultyTier)
          ? (parsed.tier as QuestionDifficultyTier)
          : localDiff.tier;

        for (const sp of seatSpecs) {
          const r = sp.r;
          const entityType = r.entityType;
          const combinedForbidden = Array.from(
            new Set([...(r.forbiddenAnswers ?? []), ...(r.forbiddenGuesses ?? [])])
          );
          const forbiddenNorm = new Set(combinedForbidden.map((x) => normalizeAnswer(x)).filter(Boolean));
          const mismatchedPriorNorm = new Set(
            (r.priorRoundEntities ?? [])
              .filter((e) => e.entityType !== entityType)
              .map((e) => normalizeAnswer(e.text))
              .filter(Boolean)
          );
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

          const seatObj =
            parsed.seats?.[sp.seatTag] ??
            (seatSpecs.length === 1 ? parsed : undefined);

          let candidateAnswer: string | null =
            typeof seatObj?.candidateAnswer === "string" && seatObj.candidateAnswer.trim()
              ? seatObj.candidateAnswer.trim()
              : null;
          let shouldPass = Boolean(seatObj?.shouldPass);
          if (candidateAnswer && !isClean(candidateAnswer)) {
            candidateAnswer = null;
            shouldPass = true;
          }
          if (!candidateAnswer) shouldPass = true;
          const wrongGuesses = Array.isArray(seatObj?.wrongGuesses)
            ? seatObj.wrongGuesses
                .map((x) => String(x ?? "").trim())
                .filter(isClean)
                .slice(0, 4)
            : [];
          const confidence =
            typeof seatObj?.confidence === "number" && Number.isFinite(seatObj.confidence)
              ? Math.max(0, Math.min(1, seatObj.confidence))
              : candidateAnswer
              ? 0.65
              : 0.2;

          const entry: BlindBotIntelResult = {
            entityType,
            candidateAnswer,
            wrongGuesses,
            confidence: shouldPass && !candidateAnswer ? Math.min(confidence, 0.35) : confidence,
            shouldPass,
            tier,
            source: "gemini",
          };
          results[r.cacheKey] = entry;
          writeSeatBatchCache(r.cacheKey, entry);
        }
      } catch {
        for (const sp of seatSpecs) {
          results[sp.r.cacheKey] = buildBlindBatchFallbackEntry(sp.r, sp.r.entityType, "timeout_or_network");
        }
      }
    }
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
