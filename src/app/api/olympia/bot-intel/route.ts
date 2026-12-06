import { NextRequest, NextResponse } from "next/server";
import type { QuestionDifficultyTier } from "@/lib/olympia/bot-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BotIntelRequest {
  questionText: string;
  subject?: string;
  round?: string;
  points?: number;
  seatId?: number;
  playstyle?: string;
  forbiddenGuesses?: string[];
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
  const seatTag = typeof req.seatId === "number" ? `s${req.seatId}` : "anon";
  const styleTag = req.playstyle || "toan_dien";
  return `${seatTag}:${styleTag}:${req.round ?? ""}:${req.points ?? ""}:${q}`;
}

function setCache(key: string, val: { tier: QuestionDifficultyTier; wrongGuesses: string[] }) {
  if (intelCache.size >= MAX_CACHE_SIZE) {
    const firstKey = intelCache.keys().next().value;
    if (firstKey !== undefined) intelCache.delete(firstKey);
  }
  intelCache.set(key, val);
}

const FORBIDDEN_SECRET_KEYS = [
  "correctAnswer",
  "answer",
  "a",
  "acceptedAnswers",
  "solution",
  "keyword",
  "explanation",
] as const;

export async function POST(req: NextRequest) {
  let body: BotIntelRequest & Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ fallback: true, error: "Invalid JSON" }, { status: 400 });
  }

  // Hard boundary: reject any secret/answer field so blind contestant AI can NEVER see answers
  if (
    body &&
    typeof body === "object" &&
    FORBIDDEN_SECRET_KEYS.some((k) => k in body && body[k] !== undefined)
  ) {
    return NextResponse.json(
      { fallback: true, error: "Secret answer fields are forbidden in blind contestant AI" },
      { status: 400 }
    );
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

  const seatIdx = typeof body.seatId === "number" ? Math.max(0, body.seatId) : 0;
  const playstyle = String(body.playstyle ?? "toan_dien").trim();
  const styleDesc =
    playstyle === "toc_do"
      ? "thiên về phản xạ nhanh, hay đoán trực giác ngắn gọn khi chưa chắc chắn"
      : playstyle === "cau_kho"
      ? "thiên về tư duy hàn lâm, hay nhầm sang khái niệm/công thức chuyên sâu gần giống"
      : playstyle === "truc_quan"
      ? "thiên về liên tưởng hình ảnh/sơ đồ/từ khóa bề mặt"
      : playstyle === "but_pha"
      ? "thiên về suy đoán táo bạo, dễ lệch sang con số/sự kiện nổi bật"
      : "học sinh THPT tư duy cân bằng, dễ nhầm các phương án cùng nhóm kiến thức";
  const forbiddenNote =
    Array.isArray(body.forbiddenGuesses) && body.forbiddenGuesses.length > 0
      ? `\n- Tránh lặp lại các đáp án đã có: ${body.forbiddenGuesses.slice(0, 6).join(", ")}`
      : "";
  const seatTemp = Number((0.35 + (seatIdx % 4) * 0.14).toFixed(2));

  const prompt = `Bạn đang đóng vai MỘT thí sinh THPT độc lập (vị trí số ${seatIdx + 1}, phong cách: ${styleDesc}) đang thi Đường lên đỉnh Olympia.
Bạn KHÔNG biết trước đáp án đúng. Hãy suy đoán 2-3 phương án sai hợp logic mà riêng thí sinh này có thể nghĩ nhầm khi đọc đề:
- Vòng: ${body.round || "chung"} | Điểm: ${body.points ?? "?"} | Lĩnh vực: ${body.subject || "chưa rõ"}
- Câu hỏi: "${questionText}"${forbiddenNote}

Yêu cầu trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{
  "tier": "trivial" | "easy" | "medium" | "hard" | "extreme",
  "wrongGuesses": ["suy đoán sai 1", "suy đoán sai 2", "suy đoán sai 3"]
}

Quy tắc:
1. "trivial": kiến thức phổ thông cơ bản/tính nhẩm/biểu đồ cơ bản. "easy": 1 dữ kiện ngắn SGK. "medium": chuẩn Olympia. "hard": suy luận nhiều bước/30đ. "extreme": cực khó/40đ.
2. "wrongGuesses": 3 phương án sai CỤ THỂ, NGẮN GỌN (1-5 từ), ĐÚNG KIỂU ĐÁP ÁN VÀ ĐÚNG LĨNH VỰC (hỏi số -> bắt buộc trả số; hỏi tỷ lệ/% -> bắt buộc trả tỷ lệ/phân số/%; hỏi chữ -> bắt buộc trả chữ đúng chủ đề). TUYỆT ĐỐI KHÔNG viết "không biết", "bỏ qua", "chưa rõ".`;

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${resolvedApiKey}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(1500),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: seatTemp,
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
