import { NextRequest, NextResponse } from "next/server";
import type { QuestionDifficultyTier } from "@/lib/olympia/bot-engine";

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

function itemKey(item: BatchItem): string {
  const q = item.questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${item.round ?? ""}:${item.points ?? ""}:${q}`;
}

export async function POST(req: NextRequest) {
  let body: { items?: BatchItem[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ fallback: true, error: "Invalid JSON" }, { status: 400 });
  }

  const rawItems = Array.isArray(body?.items) ? body.items : [];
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

  const prompt = `Bạn là chuyên gia ra đề và đánh giá thí sinh Đường lên đỉnh Olympia (VTV3).
Phân tích danh sách ${items.length} câu hỏi sau (KHÔNG cần trả lời đáp án đúng):
${numbered}

Trả về DUY NHẤT 1 JSON object có key "items" là mảng đúng ${items.length} phần tử theo đúng thứ tự:
{
  "items": [
    { "idx": 1, "tier": "trivial" | "easy" | "medium" | "hard" | "extreme", "wrongGuesses": ["sai1", "sai2", "sai3"], "banterHook": { "ask": "...", "topicNoun": "..." } | null }
  ]
}

Quy tắc:
1. "trivial": kiến thức phổ thông cơ bản/tính nhẩm/biểu đồ cơ bản (95-99% học sinh biết). "easy": 1 dữ kiện ngắn SGK. "medium": chuẩn Olympia. "hard": suy luận nhiều bước/30đ. "extreme": rất khó/40đ.
2. "wrongGuesses": 3 phương án sai CỤ THỂ, NGẮN GỌN (1-5 từ), ĐÚNG KIỂU ĐÁP ÁN VÀ ĐÚNG LĨNH VỰC với câu hỏi:
   - Câu hỏi số / năm / thế kỷ / giá trị -> BẮT BUỘC 3 phương án sai phải là số / năm / thế kỷ (tuyệt đối không trả chữ).
   - Câu hỏi tỷ lệ / tỉ lệ / xác suất / % -> BẮT BUỘC phải là tỷ lệ / phân số / % (vd "2:3", "3/4", "40%"), tuyệt đối không trả chữ.
   - Câu hỏi chữ / tên riêng / địa danh / khái niệm -> BẮT BUỘC phải là chữ đúng chủ đề (vd Kinh tế phải đoán thuật ngữ Kinh tế, tuyệt đối không đoán "Quang hợp" hay số). Không dùng "không biết", "bỏ qua".
3. "banterHook": nếu câu hỏi (đặc biệt ở tangToc, veDich, cauHoiPhu) có một chi tiết đời thường gần gũi (chơi bi, nấu ăn, nghe nhạc, đi tàu, bóng đá, đọc truyện, cà phê, du lịch, v.v.), trả về { "ask": "câu hỏi vui ngắn của MC hỏi các thí sinh (<= 18 từ)", "topicNoun": "cụm 2-4 từ (vd: chơi bi)" }; nếu câu hỏi thuần học thuật khô khan, đặt null.`;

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
        wrongGuesses?: unknown;
        banterHook?: { ask?: unknown; topicNoun?: unknown } | null;
      }>;
    };
    const results: Record<
      string,
      {
        tier: QuestionDifficultyTier;
        wrongGuesses: string[];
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
      const wrongGuesses = Array.isArray(match.wrongGuesses)
        ? match.wrongGuesses
            .map((x) => String(x ?? "").trim())
            .filter(
              (x) =>
                x.length > 0 &&
                x.length <= 60 &&
                !/^(?:không biết|chưa rõ|bỏ qua|em chịu|em quên)/i.test(x)
            )
            .slice(0, 4)
        : [];
      const rawHook = match.banterHook;
      const banterHook =
        rawHook &&
        typeof rawHook.ask === "string" &&
        rawHook.ask.trim().length >= 8 &&
        typeof rawHook.topicNoun === "string" &&
        rawHook.topicNoun.trim().length >= 2
          ? { ask: rawHook.ask.trim().slice(0, 140), topicNoun: rawHook.topicNoun.trim().slice(0, 40) }
          : null;
      results[itemKey(items[i])] = { tier, wrongGuesses, banterHook };
    }
    return NextResponse.json({ results }, { status: 200 });
  } catch {
    return NextResponse.json({ fallback: true, reason: "timeout_or_network", results: {} }, { status: 200 });
  }
}
