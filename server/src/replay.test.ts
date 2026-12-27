import type { BallData, MatchState } from '@krikbuzz/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureCommentaryClient } from './commentary.js';
import { initDb, pool } from './db.js';
import { configureInningsSummaryClient } from './inningsSummary.js';
import { loadCricsheetReplay } from './replay.js';
import { writeBall } from './writer.js';

const MATCH_ID = `test-replay-${process.pid}-${Date.now()}`;
let replay: Awaited<ReturnType<typeof loadCricsheetReplay>>;

beforeAll(async () => {
  await initDb();
  configureCommentaryClient(async () => []);
  configureInningsSummaryClient(async () => []);
  replay = await loadCricsheetReplay();
  const initialState: MatchState = { ...replay.initialState, matchId: MATCH_ID };
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, source, last_seq, state)
     VALUES ($1, $2, $3, $4, 'live', 'replay', 0, $5)`,
    [MATCH_ID, replay.title, replay.teamA, replay.teamB, JSON.stringify(initialState)],
  );
});

afterAll(async () => {
  await pool.query('DELETE FROM innings_summaries WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  await pool.end();
});

describe('Cricsheet replay', () => {
  it('writes every recorded delivery and finishes on the totals in the source file', async () => {
    expect(replay.initialState.matchId).toBe('replay-1');
    let written = 0;
    for (let attempt = 0; attempt <= replay.deliveryCount; attempt += 1) {
      const result = await writeBall(MATCH_ID, undefined, replay.source);
      if (!result) break;
      written += 1;
    }

    expect(written).toBe(replay.deliveryCount);
    const { rows } = await pool.query<{ data: BallData }>(
      'SELECT data FROM balls WHERE match_id = $1 ORDER BY seq ASC',
      [MATCH_ID],
    );
    expect(rows).toHaveLength(written);
    const finalByInnings = new Map<number, BallData>();
    for (const { data } of rows) finalByInnings.set(data.innings, data);
    expect([...finalByInnings.values()].map((ball) => ({
      runs: ball.score.runs,
      wickets: ball.score.wickets,
      overs: ball.score.overs,
    }))).toEqual(replay.innings.map((innings) => ({
      runs: innings.runs,
      wickets: innings.wickets,
      overs: `${Math.floor(innings.legalBalls / 6)}.${innings.legalBalls % 6}`,
    })));
    expect(written).toBe(rows.length);
  }, 30000);
});
