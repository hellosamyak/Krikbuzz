import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import type { HealthResponse } from '@krikbuzz/shared';
import { authRouter } from './auth.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';
import { createChatRouter } from './routes/chat.js';
import { llm, type LlmClient } from './llm.js';
import { configureCommentaryClient } from './commentary.js';
import { configureInningsSummaryClient } from './inningsSummary.js';
import { createAskRouter } from './routes/ask.js';
import { createSlidingLimiter } from './rateLimit.js';

const apiLimiter = createSlidingLimiter({
  limit: 300,
  windowMs: 60_000,
  key: (req) => req.ip ?? 'unknown',
});

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err.issues[0]?.message ?? 'Invalid request' } });
    return;
  }
  const isBadJson = err instanceof SyntaxError && 'status' in err;
  const code = isBadJson ? 'BAD_JSON' : 'INTERNAL_ERROR';
  const message = isBadJson ? 'Invalid JSON body' : 'Internal server error';
  if (!isBadJson) console.error(err);
  res.status(isBadJson ? 400 : 500).json({ error: { code, message } });
};

export function createApp(options: {
  chatLlm?: LlmClient;
  commentaryLlm?: LlmClient;
  summaryLlm?: LlmClient;
  askLlm?: LlmClient;
} = {}) {
  const app = express();
  app.use((req, res, next) => {
    const startedAt = Date.now();
    const path = req.path;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    res.on('finish', () => {
      console.log(`${req.method} ${path} ${res.statusCode} ${Date.now() - startedAt}ms`);
    });
    next();
  });
  app.use('/api', apiLimiter);
  app.use(express.json({ limit: '32kb' }));
  if (options.commentaryLlm) configureCommentaryClient(options.commentaryLlm);
  if (options.summaryLlm) configureInningsSummaryClient(options.summaryLlm);

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });
  app.use('/api/auth', authRouter);
  app.use('/api', predictionsRouter);
  app.use('/api', matchesRouter);
  app.use('/api', createAskRouter(options.askLlm ?? llm));
  app.use('/api', createChatRouter(options.chatLlm ?? llm));

  const webDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') return next();
      res.sendFile(resolve(webDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
