import Groq from 'groq-sdk';

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqCallOptions {
  temperature?: number;
  maxTokens?: number;
  apiKey?: string;
  model?: string;
}

// Configured model hierarchy with graceful failover (each model has its own 6,000-8,000 TPM quota on Groq)
export const GROQ_MODELS = [
  process.env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'allam-2-7b',
].filter(Boolean) as string[];

function getReasoningParams(model: string): Record<string, any> {
  if (model.startsWith('qwen/qwen3')) {
    return { reasoning_effort: 'none' };
  }
  if (model.startsWith('openai/gpt-oss')) {
    return { reasoning_effort: 'low' };
  }
  return {};
}

/**
 * Extracts and parses a JSON object from LLM text output, stripping <think> blocks
 * and markdown fences cleanly.
 */
function parseLlmJson<T>(rawText: string): T {
  const withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const withoutFences = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(withoutFences) as T;
  } catch {
    const firstBrace = withoutFences.indexOf('{');
    const lastBrace = withoutFences.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Could not parse valid JSON object from model response');
  }
}

/**
 * Strips any <think>...</think> reasoning tags from text responses.
 */
function cleanLlmText(rawText: string): string {
  return rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Returns a configured Groq client instance strictly on server-side.
 * Uses maxRetries: 0 so failover across models is instant instead of blocking for 20s+ on one throttled model.
 */
export function getGroqClient(overrideApiKey?: string): Groq {
  const apiKey = overrideApiKey?.trim() || process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured on the server or in .env.local');
  }
  return new Groq({ apiKey, maxRetries: 0, timeout: 25000 });
}

/**
 * Executes a text completion with automated fallback across available models.
 */
export async function groqCompleteText(
  messages: GroqMessage[],
  options: GroqCallOptions = {}
): Promise<{ text: string; model: string }> {
  const client = getGroqClient(options.apiKey);
  const modelsToTry = options.model ? [options.model, ...GROQ_MODELS.filter((m) => m !== options.model)] : GROQ_MODELS;

  let lastError: any = null;

  for (const model of modelsToTry) {
    try {
      const response = await client.chat.completions.create({
        model,
        messages,
        temperature: options.temperature ?? 0.3,
        max_tokens: options.maxTokens ?? 1800,
        ...getReasoningParams(model),
      } as any);

      const raw = response.choices?.[0]?.message?.content || '';
      const text = cleanLlmText(raw);
      if (text.length > 0) {
        return { text, model };
      }
    } catch (err: any) {
      console.warn(`Groq completion failed with model ${model}:`, err?.message || err);
      lastError = err;
      if (err?.status === 401) {
        throw new Error('Invalid GROQ_API_KEY. Please check your API key credentials.');
      }
    }
  }

  throw new Error(
    `All Groq model attempts exhausted. Last error: ${lastError?.message || 'Unknown Groq API error'}`
  );
}

/**
 * Executes a JSON completion with schema enforcement and automated fallback across models.
 */
export async function groqCompleteJson<T = any>(
  messages: GroqMessage[],
  options: GroqCallOptions = {}
): Promise<{ data: T; model: string; rawText: string }> {
  const client = getGroqClient(options.apiKey);
  const modelsToTry = options.model ? [options.model, ...GROQ_MODELS.filter((m) => m !== options.model)] : GROQ_MODELS;

  let lastError: any = null;

  for (const model of modelsToTry) {
    // Some models (e.g. gpt-oss-20b) occasionally reject strict json_object validation with HTTP 400;
    // try json_object first, then plain JSON instruction fallback on that model if 400 occurs.
    for (const useJsonMode of [true, false]) {
      try {
        const response = await client.chat.completions.create({
          model,
          messages,
          temperature: options.temperature ?? 0.25,
          max_tokens: options.maxTokens ?? 2200,
          ...getReasoningParams(model),
          ...(useJsonMode ? { response_format: { type: 'json_object' as const } } : {}),
        } as any);

        const rawText = response.choices?.[0]?.message?.content || '';
        if (!rawText.trim()) continue;

        const parsed = parseLlmJson<T>(rawText);
        return { data: parsed, model, rawText };
      } catch (err: any) {
        console.warn(
          `Groq JSON completion failed (${model}, jsonMode=${useJsonMode}):`,
          err?.message || err
        );
        lastError = err;
        if (err?.status === 401) {
          throw new Error('Invalid GROQ_API_KEY. Please check your API key credentials.');
        }
        // Only retry same model without jsonMode if strict json_object validation failed (HTTP 400)
        if (!(useJsonMode && err?.status === 400)) {
          break;
        }
      }
    }
  }

  throw new Error(
    `All Groq JSON attempts failed. Last error: ${lastError?.message || 'JSON parse / API error'}`
  );
}
