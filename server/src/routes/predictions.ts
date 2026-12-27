import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { pool } from '../db.js';
import { BUCKETS, getLeaderboard, openPredictionFor, publishLeaderboard } from '../predictions.js';
import { currentState, type MatchRow } from '../state.js';

const idParam = z.object({ id: z.string().min(1).max(100) });
const predictionBody = z.object({
  innings: z.number().int().min(1).max(100),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(BUCKETS),
});

export const predictionsRouter = Router();

predictionsRouter.post('/matches/:id/predictions', requireAuth, async (req, res, next) => {
  let client: PoolClient | undefined;
  let inTransaction = false;
  try {
    const { id } = idParam.parse(req.params);
    const input = predictionBody.parse(req.body);
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;
    const { rows } = await client.query<MatchRow>(
      'SELECT id, title, team_a, team_b, status, source, last_seq, state FROM matches WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
      return;
    }
    const { rows: lastBalls } = await client.query<{ innings: number; over_no: number }>(
      'SELECT innings, over_no FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1',
      [id],
    );
    const lastBall = lastBalls[0]
      ? { innings: lastBalls[0].innings, over: lastBalls[0].over_no }
      : undefined;
    const open = openPredictionFor(currentState(rows[0]), lastBall);
    if (input.innings !== open.innings || input.over !== open.over) {
      await client.query('ROLLBACK');
      inTransaction = false;
      res.status(409).json({ error: { code: 'LOCKED', message: 'Prediction target is closed' } });
      return;
    }
    const inserted = await client.query<{ id: string; points: number | null }>(
      `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, points`,
      [id, req.user!.id, input.innings, input.over, input.bucket],
    );
    await client.query('COMMIT');
    inTransaction = false;
    await publishLeaderboard(id);
    res.status(201).json({
      prediction: {
        id: inserted.rows[0].id,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        points: inserted.rows[0].points,
      },
    });
  } catch (err) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('prediction rollback failed', rollbackError);
      }
    }
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      res.status(409).json({ error: { code: 'DUPLICATE', message: 'Prediction already submitted' } });
      return;
    }
    next(err);
  } finally {
    client?.release();
  }
});

predictionsRouter.get('/matches/:id/leaderboard', async (req, res, next) => {
  try {
    const { id } = idParam.parse(req.params);
    const exists = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id]);
    if (exists.rowCount === 0) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
      return;
    }
    res.json({ leaderboard: await getLeaderboard(id) });
  } catch (err) {
    next(err);
  }
});
