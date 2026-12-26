import type { RequestHandler } from 'express';

export function createSlidingLimiter(options: {
  limit: number;
  windowMs: number;
  key: (req: Parameters<RequestHandler>[0]) => string;
  code?: string;
  message?: string;
}): RequestHandler {
  const hits = new Map<string, number[]>();

  return (req, res, next) => {
    const key = options.key(req);
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < options.windowMs);
    if (recent.length >= options.limit) {
      const retryAfter = Math.max(1, Math.ceil((options.windowMs - (now - recent[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        error: {
          code: options.code ?? 'RATE_LIMITED',
          message: options.message ?? 'Too many requests',
        },
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
