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

export interface BotIntelResult {
  entityType: QuestionEntityType;
  candidateAnswer: string | null;
  wrongGuesses: string[];
  confidence: number;
  shouldPass: boolean;
  tier: QuestionDifficultyTier;
  source: "gemini" | "cache";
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

const ENTITY_GUIDANCE: Record<QuestionEntityType, string> = {
  person: "TÊN NGƯỜI / NHÂN VẬT / VẬN ĐỘNG VIÊN / TÁC GIẢ / NHÀ KHOA HỌC (tuyệt đối không trả môn thể thao, tác phẩm hay địa danh)",
  place: "ĐỊA DANH (tỉnh, thành phố, quốc gia, dòng sông, biển, núi, châu lục)",
  work: "TÊN TÁC PHẨM (tác phẩm văn học, bài thơ, tiểu thuyết, ca khúc, bức tranh, bộ phim)",
  chemical: "CHẤT / NGUYÊN TỐ / HỢP CHẤT / CÔNG THỨC HÓA HỌC",
  number: "CON SỐ / SỐ LƯỢNG / ĐẠI LƯỢNG ĐO (có đơn vị nếu đề yêu cầu)",
  ratio: "TỶ LỆ / PHÂN SỐ / XÁC SUẤT (vd: 3:4, 1/2, 25%)",
  percent: "PHẦN TRĂM (vd: 25%)",
  year: "NĂM (vd: 1945, 2016)",
  century: "THẾ KỶ (vd: Thế kỷ 20)",
  general: "KHÁI NIỆM / THUẬT NGỮ / CỤM TỪ CHỦ ĐỀ PHÙ HỢP CÂU HỎI",
};

const MAX_CACHE_SIZE = 500;
const intelCache = new Map<
  string,
  {
    entityType: QuestionEntityType;
    candidateAnswer: string | null;
    wrongGuesses: string[];
    confidence: number;
    shouldPass: boolean;
    tier: QuestionDifficultyTier;
  }
>();

function setCache(
  key: string,
  val: {
    entityType: QuestionEntityType;
    candidateAnswer: string | null;
    wrongGuesses: string[];
    confidence: number;
    shouldPass: boolean;
    tier: QuestionDifficultyTier;
  }
) {
  if (intelCache.size >= MAX_CACHE_SIZE) {
    const firstKey = intelCache.keys().next().value;
    if (firstKey !== undefined) intelCache.delete(firstKey);
  }
  intelCache.set(key, val);
}

function buildFallbackPayload(
  sanitized: BlindBotIntelRequest,
  resolvedEntityType: QuestionEntityType,
  reason: string
) {
  const localDiff = estimateQuestionDifficulty({
    questionText: sanitized.questionText,
    round: sanitized.round as OlympiaRoundKey | undefined,
    points: sanitized.points,
  });
  return {
    fallback: true,
    reason,
    entityType: resolvedEntityType,
    candidateAnswer: null,
    wrongGuesses: [] as string[],
    confidence: 0,
    shouldPass: true,
    tier: localDiff.tier,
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
    return NextResponse.json({ fallback: true, error: "Request body must be a JSON object" }, { status: 400 });
  }

  // Hard boundary: recursively reject ANY secret/answer field BEFORE cache lookup or API key checks
  if (hasForbiddenSecretKeys(rawBody)) {
    return NextResponse.json(
      { fallback: true, error: "Secret answer fields are forbidden in blind contestant AI" },
      { status: 400 }
    );
  }

  const sanitized = sanitizeBlindBotIntelPayload(rawBody);
  const questionText = sanitized.questionText.trim();
  if (!questionText) {
    return NextResponse.json({ fallback: true, error: "Missing questionText" }, { status: 400 });
  }

  const subj = sanitized.visibleSubject ?? sanitized.subject ?? undefined;
  const resolvedEntityType: QuestionEntityType = VALID_ENTITY_TYPES.has(
    sanitized.entityType as QuestionEntityType
  )
    ? (sanitized.entityType as QuestionEntityType)
    : classifyQuestionEntityType(questionText, subj);

  const normalizedReq: BlindBotIntelRequest = {
    ...sanitized,
    entityType: resolvedEntityType,
  };
  const key = buildSeatIntelCacheKey(normalizedReq);
  const cached = intelCache.get(key);
  if (cached) {
    return NextResponse.json<BotIntelResult>({
      entityType: cached.entityType,
      candidateAnswer: cached.candidateAnswer,
      wrongGuesses: cached.wrongGuesses,
      confidence: cached.confidence,
      shouldPass: cached.shouldPass,
      tier: cached.tier,
      source: "cache",
    });
  }

  const resolvedGeminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const resolvedOpenAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!resolvedGeminiKey && !resolvedOpenAiKey) {
    return NextResponse.json(
      buildFallbackPayload(normalizedReq, resolvedEntityType, "no_api_key"),
      { status: 200 }
    );
  }

  const seatIdx = typeof normalizedReq.seatId === "number" ? Math.max(0, normalizedReq.seatId) : 0;
  const botTier = normalizedReq.persona?.tier ?? normalizedReq.tier ?? "tuan";
  const playstyle = String(
    normalizedReq.persona?.playstyle ?? normalizedReq.playstyle ?? "toan_dien"
  ).trim();
  const knowledge = normalizedReq.persona?.knowledge ?? normalizedReq.knowledge ?? 55;
  const boldness = normalizedReq.persona?.boldness ?? normalizedReq.boldness ?? 45;
  const composure = normalizedReq.persona?.composure ?? normalizedReq.composure ?? 52;
  const mood = normalizedReq.mood ?? "calm";

  const styleDesc =
    playstyle === "toc_do"
      ? "thiên về phản xạ nhanh, suy nghĩ ngắn gọn"
      : playstyle === "cau_kho"
      ? "thiên về tư duy hàn lâm, kiến thức sâu"
      : playstyle === "truc_quan"
      ? "thiên về liên tưởng hình ảnh/sơ đồ/từ khóa bề mặt"
      : playstyle === "but_pha"
      ? "thiên về suy đoán táo bạo khi cần bứt phá"
      : "học sinh THPT tư duy cân bằng";

  const combinedForbidden = Array.from(
    new Set([...(normalizedReq.forbiddenAnswers ?? []), ...(normalizedReq.forbiddenGuesses ?? [])])
  );
  const forbiddenNote =
    combinedForbidden.length > 0
      ? `\n- Tránh lặp lại các đáp án đã có: ${combinedForbidden.slice(0, 8).join(", ")}`
      : "";
  const priorNote =
    normalizedReq.priorRoundEntities && normalizedReq.priorRoundEntities.length > 0
      ? `\n- TUYỆT ĐỐI KHÔNG dùng lại đáp án từ vòng trước khác loại thực thể: ${normalizedReq.priorRoundEntities
          .filter((e) => e.entityType !== resolvedEntityType)
          .slice(0, 6)
          .map((e) => `${e.text} (${e.entityType})`)
          .join(", ")}`
      : "";
  const vcnvLenNote =
    normalizedReq.round === "vcnv" && normalizedReq.vcnvTargetLength
      ? `\n- Độ dài hàng ngang VCNV: đúng ${normalizedReq.vcnvTargetLength} chữ cái (không tính dấu cách)`
      : "";

  const localDiff = estimateQuestionDifficulty({
    questionText,
    round: normalizedReq.round as OlympiaRoundKey | undefined,
    points: normalizedReq.points,
  });
  const botLevel = normalizeBotSkillLevel(knowledge);
  const tiering = resolveBotLlmTiering(botLevel, localDiff.tier, {
    tier: botTier,
    mood,
    isSkimmingRush: normalizedReq.isSkimmingRush,
    round: normalizedReq.round ? String(normalizedReq.round) : undefined,
  });
  const perception = buildBotMemoryPerception({
    questionText,
    botLevel,
    tier: botTier,
    seatId: seatIdx,
    domain: normalizedReq.domain ?? subj,
    playstyle,
    mood,
    seedKey: `${seatIdx}|${botTier}|${normalizedReq.round || "chung"}`,
  });
  const botVisibleQuestion = perception.perceivedText;
  const seatSystemLine = buildSeatSystemInstruction({
    seatId: seatIdx,
    tier: botTier,
    playstyle,
    knowledge,
    mood,
    isWeakDomain: perception.isWeakDomain,
    isStrongDomain: perception.isStrongDomain,
    isSkimmingRush: normalizedReq.isSkimmingRush,
  });
  const thoughtFieldRule = tiering.allowThoughtScratchpad
    ? `\n  "thought": "nháp suy luận 1-2 bước siêu ngắn gọn trước khi chốt đáp án",`
    : "";
  const reasoningInstruction = tiering.selfVerify
    ? "3. Bạn có thể nháp 1-2 bước và TỰ KIỂM TRA LẠI đáp án 1 lần trong trường \"thought\" trước khi chốt \"candidateAnswer\"."
    : tiering.allowThoughtScratchpad
    ? "3. Bạn có thể nháp ngắn 1-2 bước trong trường \"thought\" trước khi chốt \"candidateAnswer\"."
    : "3. KHÔNG nháp dài dòng, trả lời theo trực giác/tính nhẩm nhanh ngay lập tức.";

  const isOpenEnded = isOpenEndedExplanationQuestion(questionText, normalizedReq.round);
  const maxCandidateChars = isOpenEnded ? 180 : 60;
  const lengthRule = isOpenEnded
    ? `1. Đây là câu hỏi mở/giải thích — "candidateAnswer" có thể diễn đạt tự nhiên trong 1-2 câu súc tích (tối đa ~25 từ) bằng lời của thí sinh (không cần trùng từng chữ với sách giáo khoa), khớp loại thực thể "${resolvedEntityType}".`
    : `1. "candidateAnswer" và mọi phần tử trong "wrongGuesses" PHẢI ngắn gọn (1-6 từ), khớp TUYỆT ĐỐI loại thực thể "${resolvedEntityType}". Không bao giờ trả lời sai loại (vd: hỏi vận động viên -> không trả môn thể thao hay thể thơ).`;

  const passRule =
    normalizedReq.round === "veDich"
      ? `2. Ở vòng Về Đích, thí sinh nên chủ động suy luận và đưa ra phương án tốt nhất ("shouldPass": false) nếu có cơ sở kiến thức hoặc tính toán (kể cả khi tự tin trung bình 0.45–0.70); chỉ đặt "candidateAnswer": null, "shouldPass": true khi câu quá khó hoàn toàn trắng tay.`
      : normalizedReq.round === "khoiDong"
      ? `2. Ở vòng Khởi Động, thí sinh luôn trả lời ngay mọi câu kiến thức phổ thông/cơ bản nhận ra được ("shouldPass": false, "confidence" >= 0.50); chỉ đặt "candidateAnswer": null, "shouldPass": true (confidence <= 0.30) khi câu thực sự khó/nằm ngoài tầm kiến thức ${knowledge}/100.`
      : `2. Hãy ưu tiên trả lời khi thí sinh có đủ kiến thức nhận diện câu hỏi ("shouldPass": false); chỉ đặt "candidateAnswer": null, "shouldPass": true, "confidence" <= 0.30 khi thực sự không biết hoặc câu vượt quá mức kiến thức ${knowledge}/100.`;

  const visualCluesList = normalizedReq.visualClueTexts ?? [];
  const visualCluesNote =
    visualCluesList.length > 0
      ? `\n- Dữ kiện hình ảnh / video quan sát được theo thời điểm:\n  ${visualCluesList.join("\n  ")}`
      : "";
  const mediaParts = loadServerMediaParts({
    mediaUrl: normalizedReq.mediaUrl,
    inlineMediaDataUrl: normalizedReq.inlineMediaDataUrl,
    hasTextualVideoClues: visualCluesList.length > 0,
  });
  const multimodalCueNote =
    mediaParts.length > 0 || visualCluesList.length > 0
      ? "\n- LƯU Ý QUAN SÁT: Hãy đọc kỹ hình ảnh/SVG, nghe kỹ file âm thanh (nếu là Morse/nhạc hiệu hãy giải mã) hoặc tổng hợp các mốc dữ kiện video đính kèm để tìm ra đáp án chính xác; tuyệt đối KHÔNG trả lời bừa dạng 'Hình 1' hay 'Phương án A' nếu câu hỏi không liệt kê các phương án đó."
      : "";

  const prompt = `${seatSystemLine}
Phong cách: ${styleDesc} | Táo bạo ${boldness}/100 | Bản lĩnh ${composure}/100.
Bạn hoàn toàn MÙ ĐÁP ÁN — không biết đáp án chính thức. Hãy suy luận độc lập theo đúng năng lực và trí nhớ thực tế của thí sinh này:
- Vòng: ${normalizedReq.round || "chung"} | Điểm: ${normalizedReq.points ?? "?"} | Lĩnh vực hiển thị: ${subj || "chưa rõ"}
- BẮT BUỘC đúng loại thực thể "${resolvedEntityType}": ${ENTITY_GUIDANCE[resolvedEntityType]}${vcnvLenNote}${forbiddenNote}${priorNote}${visualCluesNote}${multimodalCueNote}
- Câu hỏi: "${botVisibleQuestion}"

Trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{${thoughtFieldRule}
  "tier": "trivial" | "easy" | "medium" | "hard" | "extreme",
  "entityType": "${resolvedEntityType}",
  "candidateAnswer": "phương án trả lời ngắn gọn của thí sinh nếu nghĩ ra, hoặc null nếu hoàn toàn không biết",
  "wrongGuesses": ["phương án nhầm lẫn hợp logic 1", "phương án nhầm lẫn hợp logic 2"],
  "confidence": 0.0,
  "shouldPass": false
}

Quy tắc:
${lengthRule}
${passRule}
${reasoningInstruction}`;

  const callGeminiModel = async (modelName: string): Promise<Response> => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${resolvedGeminiKey}`;
    const generationConfig: Record<string, unknown> = {
      temperature: tiering.temperature,
      topP: tiering.topP,
      maxOutputTokens: tiering.maxOutputTokens,
      responseMimeType: "application/json",
    };
    if (modelName.startsWith("gemini-2.5")) {
      generationConfig.thinkingConfig = {
        thinkingBudget: mediaParts.length > 0 ? Math.min(tiering.thinkingBudget, 128) : tiering.thinkingBudget,
      };
    }
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(mediaParts.length > 0 ? 6400 : 4800),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, ...mediaParts] }],
        generationConfig,
      }),
    });
  };

  const callOpenAiFallback = async (): Promise<string | null> => {
    if (!resolvedOpenAiKey) return null;
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resolvedOpenAiKey}`,
      },
      signal: AbortSignal.timeout(2200),
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: Math.min(1.4, tiering.temperature),
        max_tokens: tiering.maxOutputTokens,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content ?? null;
  };

  try {
    let rawText = "";
    if (resolvedGeminiKey) {
      let response = await callGeminiModel(tiering.model);
      if (!response.ok && tiering.model !== tiering.fallbackModel) {
        response = await callGeminiModel(tiering.fallbackModel);
      }
      if (response.ok) {
        const data = await response.json();
        rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      } else if (!resolvedOpenAiKey) {
        return NextResponse.json(
          buildFallbackPayload(normalizedReq, resolvedEntityType, `http_${response.status}`),
          { status: 200 }
        );
      }
    }
    if (!rawText && resolvedOpenAiKey) {
      rawText = (await callOpenAiFallback()) ?? "";
    }
    if (!rawText) {
      return NextResponse.json(
        buildFallbackPayload(normalizedReq, resolvedEntityType, "llm_empty"),
        { status: 200 }
      );
    }
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json(
        buildFallbackPayload(normalizedReq, resolvedEntityType, "parse_error"),
        { status: 200 }
      );
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      tier?: string;
      entityType?: string;
      candidateAnswer?: unknown;
      wrongGuesses?: unknown;
      confidence?: unknown;
      shouldPass?: unknown;
    };

    const tier: QuestionDifficultyTier = VALID_TIERS.has(parsed.tier as QuestionDifficultyTier)
      ? (parsed.tier as QuestionDifficultyTier)
      : "medium";
    const entityType: QuestionEntityType = VALID_ENTITY_TYPES.has(
      parsed.entityType as QuestionEntityType
    )
      ? (parsed.entityType as QuestionEntityType)
      : resolvedEntityType;
    // Enforce server-resolved entityType when classifier was specific
    const finalEntityType =
      resolvedEntityType !== "general" ? resolvedEntityType : entityType;

    const forbiddenNorm = new Set(
      combinedForbidden.map((x) => normalizeAnswer(x)).filter(Boolean)
    );
    const mismatchedPriorNorm = new Set(
      (normalizedReq.priorRoundEntities ?? [])
        .filter((e) => e.entityType !== finalEntityType)
        .map((e) => normalizeAnswer(e.text))
        .filter(Boolean)
    );

    const isAcceptableCandidate = (cand: string): boolean => {
      if (!cand || cand.length > maxCandidateChars) return false;
      if (EXCUSE_PHRASE_RE.test(cand) || isSurrenderOrExcuseAnswer(cand)) return false;
      const norm = normalizeAnswer(cand);
      if (!norm || forbiddenNorm.has(norm) || mismatchedPriorNorm.has(norm)) return false;
      if (
        normalizedReq.round === "vcnv" &&
        typeof normalizedReq.vcnvTargetLength === "number" &&
        normalizedReq.vcnvTargetLength > 0
      ) {
        const diffLen = Math.abs(cleanVcnvWord(cand).length - normalizedReq.vcnvTargetLength);
        if (diffLen > 2) return false;
      }
      return isCandidateCompatibleWithEntity(finalEntityType, cand);
    };

    let candidateAnswer: string | null =
      typeof parsed.candidateAnswer === "string" && parsed.candidateAnswer.trim()
        ? parsed.candidateAnswer.trim()
        : null;
    let shouldPass = Boolean(parsed.shouldPass);
    let confidence =
      typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(1, parsed.confidence))
        : candidateAnswer
        ? 0.65
        : 0.2;

    if (candidateAnswer && !isAcceptableCandidate(candidateAnswer)) {
      candidateAnswer = null;
      shouldPass = true;
      confidence = Math.min(confidence, 0.25);
    }
    if (!candidateAnswer) {
      shouldPass = true;
      confidence = Math.min(confidence, 0.35);
    }

    const wrongGuesses = Array.isArray(parsed.wrongGuesses)
      ? parsed.wrongGuesses
          .map((x) => String(x ?? "").trim())
          .filter((x) => isAcceptableCandidate(x))
          .slice(0, 4)
      : [];

    const payload = {
      entityType: finalEntityType,
      candidateAnswer,
      wrongGuesses,
      confidence,
      shouldPass,
      tier,
    };
    setCache(key, payload);
    return NextResponse.json<BotIntelResult>({
      ...payload,
      source: "gemini",
    });
  } catch {
    return NextResponse.json(
      buildFallbackPayload(normalizedReq, resolvedEntityType, "timeout_or_network"),
      { status: 200 }
    );
  }
}
