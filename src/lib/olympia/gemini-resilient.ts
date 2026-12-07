/**
 * Shared resilient Gemini API caller with automatic model cascade and
 * per-model cooldown tracking across HTTP 404 (deprecated), 429 (quota), and 503 (overload).
 * Eliminates duplicated fetch/retry logic across judge-answer, bot-intel, and bot-intel/batch.
 */

export interface GeminiPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  inline_data?: {
    mime_type: string;
    data: string;
  };
}

export interface GeminiCascadeOptions {
  apiKey: string;
  parts: GeminiPart[];
  preferredModels?: string[];
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  thinkingBudget?: number;
  timeoutMs?: number;
}

export interface GeminiCascadeResult {
  ok: boolean;
  text: string;
  model: string | null;
  lastStatus?: number;
}

const DEFAULT_MODEL_CASCADE = [
  "gemini-2.5-flash",
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-3-flash-preview",
  "gemini-flash-latest",
  "gemini-3.5-flash-lite",
  "gemma-4-26b-a4b-it",
] as const;

const DEPRECATED_REMAP: Record<string, string> = {
  "gemini-2.5-flash-lite": "gemini-3.6-flash",
  "gemini-2.0-flash": "gemini-3.6-flash",
  "gemini-2.0-flash-lite": "gemini-3.1-flash-lite",
};

const modelCooldownUntil = new Map<string, number>();
let lastWorkingModel: string | null = null;

export function normalizeGeminiModelName(name?: string | null): string | null {
  const clean = String(name ?? "").trim();
  if (!clean) return null;
  return DEPRECATED_REMAP[clean] ?? clean;
}

export function buildOrderedGeminiCascade(preferredModels?: string[]): string[] {
  const now = Date.now();
  const ordered: string[] = [];
  const pushUnique = (raw?: string | null) => {
    const m = normalizeGeminiModelName(raw);
    if (m && !ordered.includes(m)) ordered.push(m);
  };
  if (lastWorkingModel && (modelCooldownUntil.get(lastWorkingModel) ?? 0) <= now) {
    pushUnique(lastWorkingModel);
  }
  for (const m of preferredModels ?? []) pushUnique(m);
  for (const m of DEFAULT_MODEL_CASCADE) pushUnique(m);

  // Put non-cooled-down models first, keeping cooled-down models only as a distant tail
  const ready = ordered.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  return ready.length > 0 ? ready : ordered;
}

function supportsThinkingBudget(modelName: string): boolean {
  return modelName.startsWith("gemini-2.5") || modelName.startsWith("gemini-3");
}

function recordModelFailureCooldown(modelName: string, status: number): void {
  const now = Date.now();
  if (status === 404) {
    modelCooldownUntil.set(modelName, now + 60 * 60 * 1000);
  } else if (status === 429) {
    modelCooldownUntil.set(modelName, now + 5 * 60 * 1000);
  } else if (status >= 500) {
    modelCooldownUntil.set(modelName, now + 8 * 1000);
  }
}

export async function callGeminiWithCascade(
  opts: GeminiCascadeOptions
): Promise<GeminiCascadeResult> {
  const apiKey = opts.apiKey.trim();
  if (!apiKey) {
    return { ok: false, text: "", model: null };
  }

  const cascade = buildOrderedGeminiCascade(opts.preferredModels);
  const perAttemptTimeoutMs = Math.max(1500, Math.min(opts.timeoutMs ?? 3600, 4200));
  let lastStatus: number | undefined;

  for (let i = 0; i < Math.min(cascade.length, 5); i++) {
    const modelName = cascade[i];
    const isGemma = modelName.startsWith("gemma-");
    const generationConfig: Record<string, unknown> = {
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.topP !== undefined ? { topP: opts.topP } : {}),
      ...(opts.maxOutputTokens !== undefined ? { maxOutputTokens: opts.maxOutputTokens } : {}),
      ...(!isGemma && opts.responseMimeType ? { responseMimeType: opts.responseMimeType } : {}),
    };
    if (!isGemma && opts.thinkingBudget !== undefined && supportsThinkingBudget(modelName)) {
      generationConfig.thinkingConfig = {
        thinkingBudget: opts.thinkingBudget,
      };
    }

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(perAttemptTimeoutMs),
        body: JSON.stringify({
          contents: [{ parts: opts.parts }],
          generationConfig,
        }),
      });
      lastStatus = res.status;
      if (!res.ok) {
        recordModelFailureCooldown(modelName, res.status);
        continue;
      }
      const data = await res.json();
      const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
      if (text) {
        lastWorkingModel = modelName;
        return { ok: true, text, model: modelName, lastStatus: res.status };
      }
    } catch {
      recordModelFailureCooldown(modelName, 504);
    }
  }

  return { ok: false, text: "", model: null, lastStatus };
}
