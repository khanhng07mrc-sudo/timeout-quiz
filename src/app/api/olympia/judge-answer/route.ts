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

Trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{"isCorrect": boolean, "reason": "giải thích siêu ngắn gọn 1 câu tiếng Việt (<= 18 từ)"}`;

  try {
    let rawText = "";
    if (resolvedApiKey) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${resolvedApiKey}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(2200),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 110,
            responseMimeType: "application/json",
          },
        }),
      });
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
        signal: AbortSignal.timeout(2200),
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.1,
          max_tokens: 110,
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
    return NextResponse.json(
      {
        isCorrect: Boolean(parsed.isCorrect),
        reason:
          typeof parsed.reason === "string" && parsed.reason.trim()
            ? parsed.reason.trim().slice(0, 140)
            : Boolean(parsed.isCorrect)
            ? "Đúng bản chất câu hỏi"
            : "Chưa đúng trọng tâm đáp án chương trình",
        matchTier,
        source: "ai_judge",
      } satisfies ClientJudgeResult,
      { status: 200 }
    );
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
