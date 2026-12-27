import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { bus } from '../bus.js';
import { isAbusive } from '../chatModeration.js';
import { chatRateLimiter, type ChatRateLimiter } from '../chatRateLimit.js';
import { pool } from '../db.js';
import { llm, type LlmClient } from '../llm.js';

const idParam = z.object({ id: z.string().min(1).max(100) });
const chatBody = z.object({ text: z.string().trim().min(1).max(280) });

export function createChatRouter(
  client: LlmClient = llm,
  limiter: ChatRateLimiter = chatRateLimiter,
) {
  const router = Router();

  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const match = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id]);
      if (match.rowCount === 0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
        return;
      }

      const { rows } = await pool.query<{ id: string; name: string; text: string; created_at: Date }>(
        `SELECT c.id, u.name, c.text, c.created_at
         FROM chat c JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT 50`,
        [id],
      );
      res.json({
        chats: rows.reverse().map((row) => ({
          id: row.id,
          name: row.name,
          text: row.text,
          at: row.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/matches/:id/chat', requireAuth, async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { text } = chatBody.parse(req.body);
      const retryAfterMs = await limiter.consume(req.user!.id);
      if (retryAfterMs !== null) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
        res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many chat messages' } });
        return;
      }

      const match = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id]);
      if (match.rowCount === 0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
        return;
      }

      if (await isAbusive(text, client)) {
        res.status(422).json({ error: { code: 'ABUSIVE_CONTENT', message: 'Message was not accepted' } });
        return;
      }

      const { rows } = await pool.query<{ id: string; created_at: Date }>(
        `INSERT INTO chat (match_id, user_id, text)
         VALUES ($1, $2, $3)
         RETURNING id, created_at`,
        [id, req.user!.id, text],
      );
      const chat = {
        id: rows[0].id,
        name: req.user!.name,
        text,
        at: rows[0].created_at.toISOString(),
      };
      bus.publish({ type: 'chat', matchId: id, ...chat });
      res.status(201).json({ chat });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
