import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import { config } from './config.js';

export const CHAT_LIMIT = 5;
export const CHAT_WINDOW_MS = 10_000;

export interface ChatRateLimiter {
  consume(userId: string): Promise<number | null>;
  close?(): Promise<void>;
}

const redisScript = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, math.max(1, tonumber(oldest[2]) + window - now)}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

export function createLocalChatRateLimiter(
  limit = CHAT_LIMIT,
  windowMs = CHAT_WINDOW_MS,
  now: () => number = Date.now,
): ChatRateLimiter {
  const hits = new Map<string, number[]>();
  return {
    async consume(userId) {
      const timestamp = now();
      const recent = (hits.get(userId) ?? []).filter((hit) => timestamp - hit < windowMs);
      if (recent.length >= limit) {
        hits.set(userId, recent);
        return Math.max(1, recent[0] + windowMs - timestamp);
      }
      recent.push(timestamp);
      hits.set(userId, recent);
      return null;
    },
  };
}

export function createRedisChatRateLimiter(url: string): ChatRateLimiter {
  const client = createClient({ url });
  client.on('error', (err) => console.error('chat rate limiter Redis error', err));
  let connecting: Promise<void> | undefined;

  async function connect(): Promise<void> {
    if (client.isOpen) return;
    if (!connecting) {
      connecting = client.connect().then(() => undefined).finally(() => {
        connecting = undefined;
      });
    }
    await connecting;
  }

  return {
    async consume(userId) {
      await connect();
      const result = await client.eval(redisScript, {
        keys: [`chat-rate:{${userId}}`],
        arguments: [
          String(Date.now()),
          String(CHAT_WINDOW_MS),
          String(CHAT_LIMIT),
          randomUUID(),
        ],
      });
      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error('Redis returned an invalid chat rate-limit result');
      }
      return Number(result[0]) === 1 ? null : Number(result[1]);
    },
    async close() {
      if (client.isOpen) await client.quit();
    },
  };
}

export const chatRateLimiter: ChatRateLimiter = config.redisUrl
  ? createRedisChatRateLimiter(config.redisUrl)
  : createLocalChatRateLimiter();

export async function closeChatRateLimiter(): Promise<void> {
  await chatRateLimiter.close?.();
}
