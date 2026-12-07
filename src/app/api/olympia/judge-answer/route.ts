import { NextRequest, NextResponse } from "next/server";
import {
  fastPathJudgeAnswer,
  normalizeJudgeMatchTier,
  type ClientJudgeMatchTier,
  type ClientJudgeResult,
  type JudgeAnswerRequest,
} from "@/lib/olympia/judge-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_JUDGE_CACHE = 400;
const verdictCache = new Map<string, ClientJudgeResult>();

function makeJudgeCacheKey(req: JudgeAnswerRequest, matchTier: ClientJudgeMatchTier): string {
  const q = String(req.questionText ?? "").trim().toLowerCase().slice(0, 180);
  const o = String(req.officialAnswer ?? "").trim().toLowerCase().slice(0, 100);
  const a = String(req.contestantAnswer ?? "").trim().toLowerCase().slice(0, 100);
  return `${matchTier}::${q}::${o}::${a}`;
}

function writeJudgeCache(key: string, val: ClientJudgeResult) {
  if (verdictCache.size >= MAX_JUDGE_CACHE) {
    const oldest = verdictCache.keys().next().value;
    if (oldest) verdictCache.delete(oldest);
  }
  verdictCache.set(key, val);
}

const TIER_RUBRIC: Record<ClientJudgeMatchTier, string> = {
  tuan:
    "CẤP ĐỘ TUẦN (thoáng theo ý chính): Chấp nhận câu trả lời đúng bản chất/ý cốt lõi dù diễn đạt khác từ ngữ, dùng từ đồng nghĩa phổ thông, hoặc thiếu 1 chi tiết phụ không làm sai lệch bản chất.",
  thang:
    "CẤP ĐỘ THÁNG (chuẩn bản chất khoa học): Yêu cầu đúng bản chất và nêu đủ ý cốt lõi; chấp nhận cách diễn đạt khác từ ngữ nhưng KHÔNG chấp nhận câu trả lời mơ hồ, quá chung chung hoặc sai lệch khái niệm.",
  quy:
    "CẤP ĐỘ QUÝ (chặt chẽ): Yêu cầu chính xác bản chất, đủ các vế trọng tâm và không dùng thuật ngữ sai; chỉ chấp nhận diễn đạt đồng nghĩa khi ý nghĩa tương đương hoàn toàn.",
  chung_ket_nam:
    "CẤP ĐỘ CHUNG KẾT NĂM (chuẩn Ban Cố Vấn khắt khe nhất): Yêu cầu chính xác cao về thuật ngữ chuyên môn, con số/đơn vị và đầy đủ mọi ý trọng tâm trong đáp án chương trình. Trả lời thiếu vế chính, lệch thuật ngữ hoặc giải thích chưa tới bản chất phải chấm SAI.",
};

export async function POST(req: NextRequest) {
  let body: JudgeAnswerRequest;
  try {
    body = (await req.json()) as JudgeAnswerRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const matchTier = normalizeJudgeMatchTier(body?.matchTier);
  const fast = fastPathJudgeAnswer({
    questionText: String(body?.questionText ?? ""),
    officialAnswer: String(body?.officialAnswer ?? ""),
    acceptedAnswers: Array.isArray(body?.acceptedAnswers) ? body.acceptedAnswers : undefined,
    contestantAnswer: String(body?.contestantAnswer ?? ""),
    round: body?.round,
    matchTier,
  });
  if (fast) {
    return NextResponse.json(fast, { status: 200 });
  }

  const cacheKey = makeJudgeCacheKey(body, matchTier);
  const cached = verdictCache.get(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { status: 200 });
  }

  const resolvedApiKey = (process.env.GEMINI_API_KEY || "").trim();
  const resolvedOpenAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!resolvedApiKey && !resolvedOpenAiKey) {
    return NextResponse.json(
      {
        isCorrect: false,
        reason: "Không khớp chuỗi trực tiếp (chưa cấu hình GEMINI_API_KEY / OPENAI_API_KEY)",
        matchTier,
        source: "fallback",
      } satisfies ClientJudgeResult,
      { status: 200 }
    );
  }

  const acceptedList = Array.isArray(body.acceptedAnswers)
    ? body.acceptedAnswers.map((x) => String(x ?? "").trim()).filter(Boolean)
    : [];
  const acceptedText = acceptedList.length > 0 ? `\n- Các đáp án chấp nhận thêm: ${acceptedList.join(" | ")}` : "";

  const prompt = `Bạn là BAN CỐ VẤN / AI HOST chấm điểm chương trình Đường lên đỉnh Olympia.
Hãy chấm ĐÚNG hoặc SAI cho câu trả lời tự nhiên của thí sinh dựa trên CHẤT LƯỢNG & BẢN CHẤT NGỮ NGHĨA:
- Vòng thi: ${body.round || "chung"}
- ${TIER_RUBRIC[matchTier]}
- Câu hỏi: "${String(body.questionText ?? "").slice(0, 420)}"
- Đáp án chương trình: "${String(body.officialAnswer ?? "").slice(0, 260)}"${acceptedText}
- Câu trả lời của thí sinh: "${String(body.contestantAnswer ?? "").slice(0, 260)}"

QUY TẮC CHẤM CHUẨN BAN CỐ VẤN:
1. Bỏ qua từ dẫn loại ("Màu xanh dương" <-> "Xanh dương", "Số 5" <-> "5", "Nguyên lý Pareto" <-> "Pareto", "Oát (W)" <-> "W") và từ đệm ("Đáp án là...", "...ạ") nếu phần lõi trùng khớp.
2. ĐỒNG NGHĨA / TÊN GỌI KHÁC CỦA CÙNG MỘT CHỦ THỂ: Chấp nhận tên gọi khác hoàn toàn tương đương (VD: "Nguyễn Huệ" <-> "Quang Trung", "Hồ Chí Minh" <-> "Nguyễn Ái Quốc", "Ag" <-> "Bạc") CHỈ KHI câu hỏi hỏi trực tiếp về chủ thể đó nói chung. PHẢI CHẤM SAI nếu câu hỏi đang hỏi đích danh một tên hiệu, tước hiệu, bút danh hoặc một khía cạnh khác (VD hỏi "Tên hiệu khi lên ngôi Hoàng đế của Nguyễn Huệ?" mà đáp "Nguyễn Huệ" là SAI).
3. Không bắt lỗi dấu thanh hoặc viết hoa/thường nhẹ trừ khi là câu hỏi chính tả hoặc ngoại ngữ.

Trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{"isCorrect": boolean, "reason": "giải thích siêu ngắn gọn 1 câu tiếng Việt (<= 18 từ)"}`;

  try {
    let rawText = "";
    if (resolvedApiKey) {
      for (const [modelName, timeoutMs] of [
        ["gemini-2.5-flash", 4200],
        ["gemini-2.5-flash-lite", 3000],
      ] as const) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${resolvedApiKey}`;
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 160,
                responseMimeType: "application/json",
                thinkingConfig: { thinkingBudget: 0 },
              },
            }),
          });
          if (response.ok) {
            const data = await response.json();
            const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
            if (txt) {
              rawText = txt;
              break;
            }
          }
        } catch {
          // Try lite model / OpenAI fallback below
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
        signal: AbortSignal.timeout(3000),
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.1,
          max_tokens: 140,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (oaiRes.ok) {
        const oaiData = await oaiRes.json();
        rawText = oaiData?.choices?.[0]?.message?.content ?? "";
      }
    }
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json(
        {
          isCorrect: false,
          reason: "Ban Cố Vấn fallback (không đọc được JSON)",
          matchTier,
          source: "fallback",
        } satisfies ClientJudgeResult,
        { status: 200 }
      );
    }
    const parsed = JSON.parse(jsonMatch[0]) as { isCorrect?: unknown; reason?: unknown };
    const result: ClientJudgeResult = {
      isCorrect: Boolean(parsed.isCorrect),
      reason:
        typeof parsed.reason === "string" && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 140)
          : Boolean(parsed.isCorrect)
          ? "Đúng bản chất câu hỏi"
          : "Chưa đúng trọng tâm đáp án chương trình",
      matchTier,
      source: "ai_judge",
    };
    writeJudgeCache(cacheKey, result);
    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        isCorrect: false,
        reason: "Ban Cố Vấn timeout — áp dụng đối chiếu tiêu chuẩn",
        matchTier,
        source: "fallback",
      } satisfies ClientJudgeResult,
      { status: 200 }
    );
  }
}
