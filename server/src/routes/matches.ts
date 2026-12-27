import type { BallData } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth.js';
import { readBallsSince } from '../balls.js';
import { publishBall } from '../bus.js';
import { pool } from '../db.js';
import { readInningsSummaries } from '../inningsSummary.js';
import { openPredictionFor } from '../predictions.js';
import { currentState, type MatchRow } from '../state.js';
import { writeBall } from '../writer.js';

const idParam = z.object({ id: z.string().min(1).max(100) });
const ballsQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
});
const simulateBody = z.object({
  balls: z.number().int().min(1).max(36).default(1),
});

function toMatch(row: MatchRow) {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    source: row.source,
    lastSeq: Number(row.last_seq),
    state: row.state,
  };
}

export const matchesRouter = Router();

matchesRouter.get('/matches', async (_req, res, next) => {
  try {
    const { rows } = await pool.query<MatchRow>(
      'SELECT id, title, team_a, team_b, status, source, last_seq, state FROM matches ORDER BY id',
    );
    res.json({ matches: rows.map(toMatch) });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/matches/:id', async (req, res, next) => {
  try {
    const { id } = idParam.parse(req.params);
    const { rows } = await pool.query<MatchRow>(
      'SELECT id, title, team_a, team_b, status, source, last_seq, state FROM matches WHERE id = $1',
      [id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
      return;
    }
    const row = rows[0];
    const state = currentState(row);
    const [{ rows: recent }, summaries] = await Promise.all([
      pool.query<{ data: BallData }>(
        'SELECT data FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 30',
        [id],
      ),
      readInningsSummaries(id),
    ]);
    res.json({
      match: toMatch(row),
      state,
      openPrediction: openPredictionFor(state, recent[0]?.data),
      lastSeq: Number(row.last_seq),
      recentBalls: recent.map((r) => r.data).reverse(),
      summaries,
    });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/matches/:id/balls', async (req, res, next) => {
  try {
    const { id } = idParam.parse(req.params);
    const { since } = ballsQuery.parse(req.query);
    const exists = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id]);
    if (exists.rowCount === 0) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
      return;
    }

    const balls = await readBallsSince(id, since);
    res.json({ balls });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  '/matches/:id/simulate',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { balls: count } = simulateBody.parse(req.body ?? {});
      const { rows: matches } = await pool.query<{ source: string }>(
        'SELECT source FROM matches WHERE id = $1',
        [id],
      );
      if (matches.length === 0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
        return;
      }
      if (matches[0].source === 'replay') {
        res.status(409).json({ error: { code: 'REPLAY_READ_ONLY', message: 'Replay matches cannot be simulated manually' } });
        return;
      }
      const written: BallData[] = [];
      for (let i = 0; i < count; i++) {
        const result = await writeBall(id, (ball) => publishBall(id, ball));
        if (!result) {
          res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
          return;
        }
        written.push(result.ball);
      }
      res.json({ balls: written, lastSeq: written[written.length - 1].seq });
    } catch (err) {
      next(err);
    }
  },
);
