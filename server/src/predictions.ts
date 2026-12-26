import type { BallData, MatchState } from '@krikbuzz/shared';
import type { PoolClient } from 'pg';
import { bus } from './bus.js';
import { pool } from './db.js';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface LeaderRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
}

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsFor(actual: Bucket, predicted: Bucket): 10 | 3 | 0 {
  const diff = Math.abs(BUCKETS.indexOf(actual) - BUCKETS.indexOf(predicted));
  return diff === 0 ? 10 : diff === 1 ? 3 : 0;
}

export function openPredictionFor(
  state: MatchState,
  lastBall?: Pick<BallData, 'innings' | 'over'>,
): { innings: number; over: number } {
  if (state.status !== 'live') return { innings: state.innings + 1, over: 1 };
  const currentOver = lastBall?.innings === state.innings
    ? lastBall.over
    : Math.floor(state.legalBalls / 6) + 1;
  return currentOver >= 20
    ? { innings: state.innings + 1, over: 1 }
    : { innings: state.innings, over: currentOver + 1 };
}

export async function scoreOverIfEnded(
  client: PoolClient,
  matchId: string,
  before: MatchState,
  after: MatchState,
  ball: BallData,
): Promise<boolean> {
  const overEnded = (after.legalBalls > before.legalBalls && after.legalBalls % 6 === 0)
    || after.status !== 'live';
  if (!overEnded) return false;

  const { rows } = await client.query<{ runs: string }>(
    `SELECT COALESCE(SUM((data->'runs'->>'bat')::int + (data->'runs'->>'extras')::int), 0) AS runs
     FROM balls WHERE match_id = $1 AND innings = $2 AND over_no = $3`,
    [matchId, ball.innings, ball.over],
  );
  const actual = bucketForRuns(Number(rows[0].runs));
  const adjacent = BUCKETS.filter((b) => pointsFor(actual, b) === 3);
  const result = await client.query(
    `UPDATE predictions SET points = CASE
       WHEN bucket = $4 THEN 10
       WHEN bucket = ANY($5::text[]) THEN 3
       ELSE 0 END
     WHERE match_id = $1 AND innings = $2 AND over_no = $3 AND points IS NULL`,
    [matchId, ball.innings, ball.over, actual, adjacent],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function getLeaderboard(matchId: string): Promise<LeaderRow[]> {
  const { rows } = await pool.query<{
    user_id: string;
    name: string;
    points: number;
    correct: number;
  }>(
    `SELECT u.id AS user_id, u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS correct,
            MIN(p.created_at) AS first_at
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, first_at ASC, u.id ASC`,
    [matchId],
  );
  return rows.map((r, i) => ({
    rank: i + 1,
    userId: r.user_id,
    name: r.name,
    points: r.points,
    correct: r.correct,
  }));
}

export async function publishLeaderboard(matchId: string): Promise<void> {
  const top = (await getLeaderboard(matchId)).slice(0, 10);
  bus.publish({ type: 'leaderboard', matchId, top });
}
