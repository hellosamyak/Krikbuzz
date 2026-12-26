import type { BallData } from '@krikbuzz/shared';
import { pool } from './db.js';

export const BALLS_PAGE_SIZE = 500;

export async function readBallsSince(
  matchId: string,
  since: number,
  maxSeq?: number,
): Promise<BallData[]> {
  const balls: BallData[] = [];
  let cursor = since;
  while (true) {
    const { rows } = await pool.query<{ seq: string; data: BallData }>(
      `SELECT seq, data FROM balls
       WHERE match_id = $1 AND seq > $2 AND ($3::bigint IS NULL OR seq <= $3::bigint)
       ORDER BY seq ASC LIMIT $4`,
      [matchId, cursor, maxSeq ?? null, BALLS_PAGE_SIZE],
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      balls.push(row.data);
      cursor = Number(row.seq);
    }
    if (rows.length < BALLS_PAGE_SIZE) break;
  }
  return balls;
}
