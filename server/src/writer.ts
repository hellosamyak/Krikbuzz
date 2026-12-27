import { apply, createBallData, startNextInnings } from '@krikbuzz/shared';
import type { BallData, MatchState } from '@krikbuzz/shared';
import { pool } from './db.js';
import { scoreOverIfEnded, publishLeaderboard } from './predictions.js';
import { battingOrderFor, generateDelivery, initialSim, nextGameSim } from './script.js';
import { currentState, type MatchRow } from './state.js';
import { enqueueCommentary } from './commentary.js';
import { enqueueInningsSummary } from './inningsSummary.js';

export type PublishBall = (ball: BallData) => void;

export interface WriteBallResult {
  ball: BallData;
  state: MatchState;
}

export async function writeBall(matchId: string, publish?: PublishBall): Promise<WriteBallResult | null> {
  const client = await pool.connect();
  let result: WriteBallResult;
  let scored = false;

  try {
    await client.query('BEGIN');
    const { rows } = await client.query<MatchRow>(
      'SELECT id, title, team_a, team_b, status, last_seq, state FROM matches WHERE id = $1 FOR UPDATE',
      [matchId],
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const row = rows[0];
    let state = currentState(row, true);
    if (state.status !== 'live') {
      const nextInnings = startNextInnings(state, battingOrderFor(state.bowlingTeam));
      nextInnings.sim = state.innings % 2 === 0
        ? nextGameSim(state.sim ?? initialSim())
        : state.sim ?? initialSim();
      state = nextInnings;
    }

    const { delivery, commentary, sim } = generateDelivery(state);
    const next = apply(state, delivery);
    next.sim = sim;
    const seq = Number(row.last_seq) + 1;
    const ball = createBallData(state, next, delivery, { seq, commentary });

    await client.query(
      `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, commentary, commentary_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [matchId, seq, ball.innings, ball.over, ball.ball, JSON.stringify(ball), commentary, 'template'],
    );
    await client.query(
      'UPDATE matches SET last_seq = $1, state = $2 WHERE id = $3',
      [seq, JSON.stringify(next), matchId],
    );
    scored = await scoreOverIfEnded(client, matchId, state, next, ball);
    await client.query('COMMIT');
    result = { ball, state: next };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  publish?.(result.ball);
  enqueueCommentary(matchId, result.ball);
  if (result.state.status !== 'live') enqueueInningsSummary(matchId, result.ball.innings);
  if (scored) await publishLeaderboard(matchId);
  return result;
}
