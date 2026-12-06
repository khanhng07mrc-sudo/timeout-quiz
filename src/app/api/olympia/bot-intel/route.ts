import { NextRequest, NextResponse } from "next/server";
import type { QuestionDifficultyTier } from "@/lib/olympia/bot-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BotIntelRequest {
  questionText: string;
  subject?: string;
  round?: string;
  points?: number;
}

export interface BotIntelResult {
  tier: QuestionDifficultyTier;
  wrongGuesses: string[];
  source: "gemini" | "cache";
}

const VALID_TIERS = new Set<QuestionDifficultyTier>([
  "trivial",
  "easy",
  "medium",
  "hard",
  "extreme",
]);

const MAX_CACHE_SIZE = 500;
const intelCache = new Map<string, { tier: QuestionDifficultyTier; wrongGuesses: string[] }>();

function cacheKey(req: BotIntelRequest): string {
  const q = req.questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${req.round ?? ""}:${req.points ?? ""}:${q}`;
}

function setCache(key: string, val: { tier: QuestionDifficultyTier; wrongGuesses: string[] }) {
  if (intelCache.size >= MAX_CACHE_SIZE) {
    const firstKey = intelCache.keys().next().value;
    if (firstKey !== undefined) intelCache.delete(firstKey);
  }
  intelCache.set(key, val);
}

export async function POST(req: NextRequest) {
  let body: BotIntelRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ fallback: true, error: "Invalid JSON" }, { status: 400 });
  }

  const questionText = String(body?.questionText ?? "").trim();
  if (!questionText) {
    return NextResponse.json({ fallback: true, error: "Missing questionText" }, { status: 400 });
  }

  const key = cacheKey(body);
  const cached = intelCache.get(key);
  if (cached) {
    return NextResponse.json<BotIntelResult>({
      tier: cached.tier,
      wrongGuesses: cached.wrongGuesses,
      source: "cache",
    });
  }

  const resolvedApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!resolvedApiKey) {
    return NextResponse.json({ fallback: true, reason: "no_api_key" }, { status: 200 });
  }

  const prompt = `Bạn là chuyên gia ra đề và đánh giá thí sinh Đường lên đỉnh Olympia (VTV3).
Hãy phân tích câu hỏi sau (KHÔNG cần trả lời đáp án đúng):
- Vòng: ${body.round || "chung"} | Điểm: ${body.points ?? "?"} | Lĩnh vực: ${body.subject || "chưa rõ"}
- Câu hỏi: "${questionText}"

Yêu cầu trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{
  "tier": "trivial" | "easy" | "medium" | "hard" | "extreme",
  "wrongGuesses": ["đáp án sai hợp lý 1", "đáp án sai hợp lý 2", "đáp án sai hợp lý 3"]
}

Quy tắc:
1. "trivial": kiến thức phổ thông cực cơ bản, tính nhẩm, biểu đồ cơ bản (vd: biểu đồ tròn biểu thị cơ cấu/tỉ lệ %), định nghĩa hiển nhiên -> 95-99% học sinh THPT biết.
2. "easy": nhớ 1 dữ kiện ngắn trực diện SGK. "medium": kiến thức chuẩn Olympia. "hard": câu suy luận nhiều bước/30đ. "extreme": câu cực khó/40đ/mật mã.
3. "wrongGuesses": đúng 3 phương án sai CỤ THỂ, NGẮN GỌN (1-5 từ), cùng loại/cùng trường nghĩa với câu hỏi (vd hỏi về biểu đồ tròn thì đoán "Tốc độ tăng trưởng", "Số lượng tuyệt đối"...). TUYỆT ĐỐI KHÔNG viết "không biết", "bỏ qua", "chưa rõ".`;

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${resolvedApiKey}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(1500),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 220,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      return NextResponse.json({ fallback: true, reason: `http_${response.status}` }, { status: 200 });
    }

    const data = await response.json();
    const rawText: string = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return NextResponse.json({ fallback: true, reason: "parse_error" }, { status: 200 });
    }

    const parsed = JSON.parse(jsonMatch[0]) as { tier?: string; wrongGuesses?: unknown };
    const tier: QuestionDifficultyTier = VALID_TIERS.has(parsed.tier as QuestionDifficultyTier)
      ? (parsed.tier as QuestionDifficultyTier)
      : "medium";
    const wrongGuesses = Array.isArray(parsed.wrongGuesses)
      ? parsed.wrongGuesses
          .map((x) => String(x ?? "").trim())
          .filter(
            (x) =>
              x.length > 0 &&
              x.length <= 60 &&
              !/^(?:không biết|chưa rõ|bỏ qua|em chịu|em quên)/i.test(x)
          )
          .slice(0, 4)
      : [];

    setCache(key, { tier, wrongGuesses });
    return NextResponse.json<BotIntelResult>({
      tier,
      wrongGuesses,
      source: "gemini",
    });
  } catch {
    return NextResponse.json({ fallback: true, reason: "timeout_or_network" }, { status: 200 });
  }
}
