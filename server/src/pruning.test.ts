import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initDb, pool } from './db.js';
import { pruneOldBalls } from './pruning.js';

const suffix = `${process.pid}-${Date.now()}`;
const finishedMatchId = `test-prune-finished-${suffix}`;
const liveMatchId = `test-prune-live-${suffix}`;
const userEmail = `test-prune-${suffix}@example.com`;
let userId: string | undefined;
let dbInitialized = false;

async function createMatch(id: string, stateStatus: string): Promise<void> {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Pruning Test', 'Northern Falcons', 'Coastal Titans', 'live', 1, $2::jsonb)`,
    [id, JSON.stringify({ status: stateStatus })],
  );
}

async function createBall(matchId: string, seq: number, ageDays: number): Promise<void> {
  await pool.query(
    `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, created_at)
     VALUES ($1, $2, 1, 1, 1, '{}'::jsonb, now() - ($3::int * INTERVAL '1 day'))`,
    [matchId, seq, ageDays],
  );
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
});

afterAll(async () => {
  if (dbInitialized) {
    await pool.query('DELETE FROM predictions WHERE match_id = $1', [finishedMatchId]);
    await pool.query('DELETE FROM balls WHERE match_id IN ($1, $2)', [finishedMatchId, liveMatchId]);
    await pool.query("DELETE FROM balls WHERE match_id = 'demo' AND seq = -1");
    await pool.query('DELETE FROM matches WHERE id IN ($1, $2)', [finishedMatchId, liveMatchId]);
    if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  }
  await pool.end();
});

describe('ball retention pruning', () => {
  it('deletes only expired balls from completed non-current matches', async () => {
    await createMatch(finishedMatchId, 'finished');
    await createMatch(liveMatchId, 'live');
    await createBall(finishedMatchId, 1, 6);
    await createBall(finishedMatchId, 2, 4);
    await createBall(liveMatchId, 1, 6);
    await createBall('demo', -1, 6);

    const { rows: users } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, 'unused', 'Pruning Test User')
       RETURNING id`,
      [userEmail],
    );
    userId = users[0].id;
    await pool.query(
      `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket)
       VALUES ($1, $2, 1, 1, '0-5')`,
      [finishedMatchId, userId],
    );

    expect(await pruneOldBalls(5)).toBe(1);
    const { rows: remaining } = await pool.query<{ match_id: string; seq: string }>(
      `SELECT match_id, seq FROM balls
       WHERE match_id IN ($1, $2) OR (match_id = 'demo' AND seq = -1)
       ORDER BY match_id, seq`,
      [finishedMatchId, liveMatchId],
    );
    expect(remaining).toHaveLength(3);
    expect(remaining).toEqual(expect.arrayContaining([
      { match_id: finishedMatchId, seq: '2' },
      { match_id: liveMatchId, seq: '1' },
      { match_id: 'demo', seq: '-1' },
    ]));
    const { rows: retainedReferences } = await pool.query<{ matches: number; users: number }>(
      `SELECT
         (SELECT count(*)::int FROM predictions WHERE match_id = $1) AS matches,
         (SELECT count(*)::int FROM users WHERE id = $2) AS users`,
      [finishedMatchId, userId],
    );
    expect(retainedReferences[0]).toEqual({ matches: 1, users: 1 });
  });
});
