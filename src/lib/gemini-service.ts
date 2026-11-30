import { prisma } from '@/lib/prisma';

export interface GeminiConfig {
  apiKey: string;
  modelName: string;
}

export async function loadGeminiConfig(): Promise<GeminiConfig> {
  const settings = await prisma.storeSetting.findMany({
    where: {
      key: { in: ['GEMINI_API_KEY', 'AI_MODEL_NAME'] },
    },
  });
  const map = new Map(settings.map((s) => [s.key, s.value]));
  const apiKey = (map.get('GEMINI_API_KEY') || process.env.GEMINI_API_KEY || '').trim();
  const modelName = (map.get('AI_MODEL_NAME') || process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  return { apiKey, modelName };
}

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

export async function callGeminiGenerateContent(opts: {
  parts: GeminiPart[];
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string }> {
  const { apiKey, modelName } = await loadGeminiConfig();
  if (!apiKey) {
    throw new Error('GEMINI_NOT_CONFIGURED');
  }

  const candidates = Array.from(
    new Set(
      [
        modelName,
        'gemini-2.5-flash',
        'gemini-flash-latest',
        'gemini-flash-lite-latest',
      ].filter(Boolean)
    )
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = {
    contents: [{ role: 'user', parts: opts.parts }],
    generationConfig: {
      temperature: opts.temperature ?? 0.35,
      maxOutputTokens: opts.maxOutputTokens ?? 1200,
      topP: 0.95,
      ...(opts.responseMimeType ? { responseMimeType: opts.responseMimeType } : {}),
    },
  };
  if (opts.systemInstruction) {
    body.systemInstruction = { parts: [{ text: opts.systemInstruction }] };
  }

  let lastError: Error | null = null;
  for (const model of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 45000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const jsonText = await res.text();
      if (!res.ok) {
        lastError = new Error(`Gemini (${model}) HTTP ${res.status}: ${jsonText.slice(0, 300)}`);
        if (res.status === 401 || res.status === 403 || jsonText.includes('API_KEY_INVALID')) {
          break;
        }
        continue;
      }

      const data = JSON.parse(jsonText);
      const outText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (outText.trim()) {
        return { text: outText.trim(), modelUsed: model };
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Gemini returned empty response');
}
