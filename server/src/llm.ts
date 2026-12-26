import { config } from './config.js';

export type LlmPriority = 'ask' | 'moderation' | 'commentary';
export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface LlmOptions {
  json: boolean;
  timeoutMs: number;
  priority: LlmPriority;
}

export type LlmClient = (messages: LlmMessage[], options: LlmOptions) => Promise<unknown>;

export interface LlmProvider {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export type LlmProviderName = 'primary' | 'fallback';

interface Bucket {
  capacity: number;
  tokens: number;
  refillPerMs: number;
  updatedAt: number;
}

function createBucket(capacity: number, intervalMs: number, now: number): Bucket {
  return { capacity, tokens: capacity, refillPerMs: capacity / intervalMs, updatedAt: now };
}

function waitForToken(bucket: Bucket, now: number): number {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(bucket.capacity, bucket.tokens + elapsed * bucket.refillPerMs);
  bucket.updatedAt = now;
  return bucket.tokens >= 1 ? 0 : Math.ceil((1 - bucket.tokens) / bucket.refillPerMs);
}

function takeToken(bucket: Bucket): void {
  bucket.tokens -= 1;
}

export class LlmRateLimitError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('LLM request capacity exhausted');
    this.name = 'LlmRateLimitError';
  }
}

export class LlmRateLimiter {
  private readonly minute: Bucket;
  private readonly day: Bucket;
  private readonly commentaryMinute: Bucket;
  private readonly commentaryDay: Bucket;

  constructor(
    rpm: number,
    rpd: number,
    private readonly commentaryShare = 0.8,
    now = Date.now(),
  ) {
    this.minute = createBucket(rpm, 60_000, now);
    this.day = createBucket(rpd, 86_400_000, now);
    this.commentaryMinute = createBucket(Math.floor(rpm * commentaryShare), 60_000, now);
    this.commentaryDay = createBucket(Math.floor(rpd * commentaryShare), 86_400_000, now);
  }

  acquire(priority: LlmPriority, now = Date.now()): void {
    const buckets = priority === 'commentary'
      ? [this.minute, this.day, this.commentaryMinute, this.commentaryDay]
      : [this.minute, this.day];
    const waits = buckets.map((bucket) => waitForToken(bucket, now));
    const retryAfterMs = Math.max(...waits);
    if (retryAfterMs > 0) throw new LlmRateLimitError(retryAfterMs);
    for (const bucket of buckets) takeToken(bucket);
  }
}

function configuredProvider(
  name: string,
  values: [string | undefined, string | undefined, string | undefined],
): LlmProvider | undefined {
  const [baseUrl, apiKey, model] = values;
  if (!baseUrl && !apiKey && !model) return undefined;
  if (!baseUrl || !apiKey || !model) {
    throw new Error(`${name} requires a base URL, API key, and model`);
  }
  return { baseUrl, apiKey, model };
}

function endpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

function retryDelay(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return Math.min(1000, 250 * (2 ** attempt));
}

function contentFrom(payload: unknown): string {
  if (
    typeof payload === 'object' && payload !== null
    && 'choices' in payload && Array.isArray(payload.choices)
  ) {
    const choice = payload.choices[0];
    if (
      typeof choice === 'object' && choice !== null
      && 'message' in choice && typeof choice.message === 'object' && choice.message !== null
      && 'content' in choice.message && typeof choice.message.content === 'string'
    ) {
      return choice.message.content;
    }
  }
  throw new Error('LLM provider returned an invalid response');
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createLlmClient(options: {
  providers?: LlmProvider[];
  limiter?: LlmRateLimiter;
  fetcher?: typeof fetch;
} = {}): LlmClient {
  const providers = options.providers ?? [
    configuredProvider('LLM', [config.llmBaseUrl, config.llmApiKey, config.llmModel]),
    configuredProvider('LLM_FALLBACK', [
      config.llmFallbackBaseUrl,
      config.llmFallbackApiKey,
      config.llmFallbackModel,
    ]),
  ].filter((provider): provider is LlmProvider => provider !== undefined);
  const limiter = options.limiter ?? new LlmRateLimiter(config.llmRpm, config.llmRpd);
  const fetcher = options.fetcher ?? fetch;

  return async (messages, requestOptions) => {
    if (providers.length === 0) throw new Error('No LLM provider is configured');
    const deadline = Date.now() + requestOptions.timeoutMs;
    let lastError: unknown;

    for (const provider of providers) {
      let attempt = 0;
      while (Date.now() < deadline) {
        limiter.acquire(requestOptions.priority);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), Math.max(1, deadline - Date.now()));
        try {
          const response = await fetcher(endpoint(provider.baseUrl), {
            method: 'POST',
            headers: {
              authorization: `Bearer ${provider.apiKey}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              model: provider.model,
              messages,
              ...(requestOptions.json ? { response_format: { type: 'json_object' } } : {}),
            }),
            signal: controller.signal,
          });
          if (response.status === 429) {
            const delay = retryDelay(response, attempt);
            if (attempt < 2 && Date.now() + delay < deadline) {
              attempt += 1;
              await pause(delay);
              continue;
            }
            throw new Error('LLM provider rate limited the request');
          }
          if (!response.ok) throw new Error(`LLM provider returned HTTP ${response.status}`);
          const content = contentFrom(await response.json());
          return requestOptions.json ? JSON.parse(content) as unknown : content;
        } catch (err) {
          lastError = err;
          if (err instanceof LlmRateLimitError) throw err;
          break;
        } finally {
          clearTimeout(timeout);
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('LLM request timed out');
  };
}

export function createConfiguredLlmClient(name: LlmProviderName): LlmClient {
  const provider = name === 'primary'
    ? configuredProvider('LLM', [config.llmBaseUrl, config.llmApiKey, config.llmModel])
    : configuredProvider('LLM_FALLBACK', [
      config.llmFallbackBaseUrl,
      config.llmFallbackApiKey,
      config.llmFallbackModel,
    ]);
  if (!provider) throw new Error(`${name} LLM provider is not configured`);
  return createLlmClient({ providers: [provider] });
}

export const llm = createLlmClient();
