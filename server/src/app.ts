import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const isBadJson = err instanceof SyntaxError && 'status' in err;
  const code = isBadJson ? 'BAD_JSON' : 'INTERNAL_ERROR';
  const message = isBadJson ? 'Invalid JSON body' : 'Internal server error';
  if (!isBadJson) console.error(err);
  res.status(isBadJson ? 400 : 500).json({ error: { code, message } });
};

export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });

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
