import { describe, expect, it, vi } from 'vitest';
import { containsBlockedWord, isAbusive } from './chatModeration.js';
import { createLlmClient, LlmRateLimitError, LlmRateLimiter } from './llm.js';

describe('chat moderation', () => {
  it('normalizes disguised English and Hinglish abuse but matches whole words', () => {
    expect(containsBlockedWord('That was f.u.c.k!')).toBe(true);
    expect(containsBlockedWord('Chuuutiya')).toBe(true);
    expect(containsBlockedWord('Scunthorpe United innings')).toBe(false);
    expect(containsBlockedWord('He got murdered for 24')).toBe(false);
  });

  it('uses the blocklist verdict when the LLM is unavailable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(isAbusive('A normal cricket comment', async () => {
        throw new Error('provider unavailable');
      })).resolves.toBe(false);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });
});

describe('LLM request capacity', () => {
  it('reserves capacity from commentary for higher-priority requests', () => {
    const limiter = new LlmRateLimiter(5, 5, 0.8, 1000);
    for (let i = 0; i < 4; i += 1) limiter.acquire('commentary', 1000);

    expect(() => limiter.acquire('commentary', 1000)).toThrow(LlmRateLimitError);
    expect(() => limiter.acquire('moderation', 1000)).not.toThrow();
    expect(() => limiter.acquire('ask', 1000)).toThrow(LlmRateLimitError);
  });
});

describe('OpenAI-compatible LLM client', () => {
  it('sends JSON-mode chat completions and parses the model result', async () => {
    const client = createLlmClient({
      providers: [{ baseUrl: 'https://llm.example/v1/', apiKey: 'test-key', model: 'test-model' }],
      limiter: new LlmRateLimiter(2, 2),
      fetcher: async (url, init) => {
        expect(url).toBe('https://llm.example/v1/chat/completions');
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-key');
        expect(JSON.parse(String(init?.body))).toMatchObject({
          model: 'test-model',
          response_format: { type: 'json_object' },
        });
        return new Response(JSON.stringify({
          choices: [{ message: { content: '{"abusive":false}' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    await expect(client(
      [{ role: 'user', content: 'Is this abusive?' }],
      { json: true, timeoutMs: 2000, priority: 'moderation' },
    )).resolves.toEqual({ abusive: false });
  });
});
