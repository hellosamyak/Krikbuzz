import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BallData, ExtraType, MatchState } from '@krikbuzz/shared';
import { createInitialState } from '@krikbuzz/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { bus } from './bus.js';
import { initDb, pool } from './db.js';
import { bucketForRuns, pointsFor, scoreOverIfEnded } from './predictions.js';
import { battingOrderFor } from './script.js';
import { writeBall } from './writer.js';

const RUN = `${process.pid}-${Date.now()}`;
const MATCH_ID = `test-pred-${RUN}`;
const userIds: string[] = [];
const leaderEvents: Array<{ matchId: string; top: unknown[] }> = [];

let server: Server | undefined;
let base: string;
let unsubscribe: (() => void) | undefined;
let dbInitialized = false;

async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  });
  return { status: res.status, body: await res.json() };
}

async function createUser(label: string): Promise<{ token: string; id: string }> {
  const result = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email: `${label}-${RUN}@example.test`, password: 'password123', name: label }),
  });
  expect(result.status).toBe(201);
  userIds.push(result.body.user.id);
  return { token: result.body.token, id: result.body.user.id };
}

function baseState(overrides: Partial<MatchState> = {}): MatchState {
  return {
    ...createInitialState({
      matchId: MATCH_ID,
      innings: 1,
      battingTeam: 'Northern Falcons',
      bowlingTeam: 'Coastal Titans',
      battingOrder: battingOrderFor('Northern Falcons'),
    }),
    ...overrides,
  };
}

function syntheticBall(
  seq: number,
  innings: number,
  over: number,
  ball: number,
  totalRuns: number,
  extraType: ExtraType = null,
): BallData {
  const illegal = extraType === 'wide' || extraType === 'noball';
  const extras = extraType === null ? 0 : totalRuns;
  return {
    type: 'ball',
    seq,
    matchId: MATCH_ID,
    innings,
    over,
    ball,
    batter: 'Batter',
    nonStriker: 'NonStriker',
    bowler: 'Bowler',
    runs: { bat: totalRuns - extras, extras },
    extraType,
    wicket: null,
    legal: !illegal,
    score: { runs: totalRuns, wickets: 0, overs: '0.0', runRate: 0, target: null },
    commentary: '',
  };
}

async function insertSyntheticBall(
  seq: number,
  innings: number,
  over: number,
  ball: number,
  totalRuns: number,
  extraType: ExtraType = null,
): Promise<void> {
  const data = syntheticBall(seq, innings, over, ball, totalRuns, extraType);
  await pool.query(
    `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, commentary_source)
     VALUES ($1, $2, $3, $4, $5, $6, 'sim')`,
    [MATCH_ID, seq, innings, over, ball, JSON.stringify(data)],
  );
}

async function seedCompletedFirstOver(): Promise<void> {
  for (let ball = 1; ball <= 6; ball += 1) {
    await insertSyntheticBall(ball, 1, 1, ball, 0);
  }
  await pool.query(
    'UPDATE matches SET last_seq = 6, state = $1 WHERE id = $2',
    [JSON.stringify(baseState({ legalBalls: 6 })), MATCH_ID],
  );
}

async function submitPrediction(
  token: string,
  innings: number,
  over: number,
  bucket: string,
) {
  return api(`/api/matches/${MATCH_ID}/predictions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ innings, over, bucket }),
  });
}

async function overRuns(innings: number, over: number): Promise<number> {
  const { rows } = await pool.query<{ runs: string }>(
    `SELECT COALESCE(SUM((data->'runs'->>'bat')::int + (data->'runs'->>'extras')::int), 0) AS runs
     FROM balls WHERE match_id = $1 AND innings = $2 AND over_no = $3`,
    [MATCH_ID, innings, over],
  );
  return Number(rows[0].runs);
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Predictions Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)`,
    [MATCH_ID],
  );
  const listeningServer = createApp().listen(0);
  server = listeningServer;
  await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
  base = `http://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
  unsubscribe = bus.subscribe(MATCH_ID, (event) => {
    if (event.type === 'leaderboard') leaderEvents.push(event);
  });
});

beforeEach(async () => {
  await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
  await pool.query(
    'UPDATE matches SET status = $1, last_seq = 0, state = $2 WHERE id = $3',
    ['live', JSON.stringify(baseState()), MATCH_ID],
  );
  leaderEvents.length = 0;
});

afterAll(async () => {
  unsubscribe?.();
  const activeServer = server;
  if (activeServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      activeServer.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (dbInitialized) {
    await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
    if (userIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
  }
  await pool.end();
});

describe('predictions', () => {
  it('serializes a prediction race with the first delivery of its target over', async () => {
    const user = await createUser('Race');
    await seedCompletedFirstOver();

    const snapshot = await api(`/api/matches/${MATCH_ID}`);
    expect(snapshot.body.openPrediction).toEqual({ innings: 1, over: 2 });

    const [prediction] = await Promise.all([
      submitPrediction(user.token, 1, 2, '0-5'),
      writeBall(MATCH_ID),
    ]);
    expect([201, 409]).toContain(prediction.status);
    if (prediction.status === 409) {
      expect(prediction.body.error.code).toBe('LOCKED');
    }

    const later = await submitPrediction(user.token, 1, 2, '0-5');
    expect(later.status).toBe(409);
    expect(later.body.error.code).toBe('LOCKED');
  });

  it('locks on a wide even though the legal-ball count does not change', async () => {
    const user = await createUser('Wide');
    await seedCompletedFirstOver();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const state = baseState({ legalBalls: 6, runs: 1 });
      const ball = syntheticBall(7, 1, 2, 1, 1, 'wide');
      await client.query(
        `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, commentary_source)
         VALUES ($1, $2, $3, $4, $5, $6, 'sim')`,
        [MATCH_ID, 7, 1, 2, 1, JSON.stringify(ball)],
      );
      await client.query(
        'UPDATE matches SET last_seq = 7, state = $1 WHERE id = $2',
        [JSON.stringify(state), MATCH_ID],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const locked = await submitPrediction(user.token, 1, 2, '0-5');
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('LOCKED');
  });

  it('rejects parallel duplicate submissions through the unique constraint', async () => {
    const user = await createUser('Duplicate');
    await seedCompletedFirstOver();

    const results = await Promise.all([
      submitPrediction(user.token, 1, 2, '6-10'),
      submitPrediction(user.token, 1, 2, '6-10'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(results.find((result) => result.status === 409)?.body.error.code).toBe('DUPLICATE');
  });

  it('scores exact, adjacent, and missed buckets at over end and publishes the leaderboard', async () => {
    const exact = await createUser('Exact');
    const adjacent = await createUser('Adjacent');
    const miss = await createUser('Miss');
    await seedCompletedFirstOver();

    expect((await submitPrediction(exact.token, 1, 2, '11+')).status).toBe(201);
    expect((await submitPrediction(adjacent.token, 1, 2, '6-10')).status).toBe(201);
    expect((await submitPrediction(miss.token, 1, 2, '0-5')).status).toBe(201);

    for (let ball = 1; ball <= 5; ball += 1) {
      await insertSyntheticBall(6 + ball, 1, 2, ball, 3, 'bye');
    }
    const before = baseState({ legalBalls: 11, runs: 15 });
    await pool.query(
      'UPDATE matches SET last_seq = 11, state = $1 WHERE id = $2',
      [JSON.stringify(before), MATCH_ID],
    );

    let result: Awaited<ReturnType<typeof writeBall>> = null;
    for (let i = 0; i < 20; i += 1) {
      result = await writeBall(MATCH_ID);
      if (result?.state.legalBalls === 12) break;
    }
    expect(result?.state.legalBalls).toBe(12);
    expect(await overRuns(1, 2)).toBeGreaterThanOrEqual(15);
    expect(bucketForRuns(await overRuns(1, 2))).toBe('11+');

    const { rows } = await pool.query<{ user_id: string; points: number }>(
      'SELECT user_id, points FROM predictions WHERE match_id = $1 AND innings = 1 AND over_no = 2',
      [MATCH_ID],
    );
    expect(rows.find((row) => row.user_id === exact.id)?.points).toBe(10);
    expect(rows.find((row) => row.user_id === adjacent.id)?.points).toBe(3);
    expect(rows.find((row) => row.user_id === miss.id)?.points).toBe(0);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      expect(await scoreOverIfEnded(
        client,
        MATCH_ID,
        before,
        result!.state,
        result!.ball,
      )).toBe(false);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const leaderboard = await api(`/api/matches/${MATCH_ID}/leaderboard`);
    expect(leaderboard.body.leaderboard).toHaveLength(3);
    expect(leaderboard.body.leaderboard[0]).toMatchObject({ userId: exact.id, points: 10, correct: 1 });
    expect(leaderEvents.at(-1)?.top).toEqual(leaderboard.body.leaderboard.slice(0, 10));
  });

  it('scores an over cut short by an innings break', async () => {
    const user = await createUser('ShortOver');
    const inningsBreak = baseState({ status: 'innings_break', wickets: 10, legalBalls: 2 });
    await pool.query(
      'UPDATE matches SET state = $1 WHERE id = $2',
      [JSON.stringify(inningsBreak), MATCH_ID],
    );
    expect((await submitPrediction(user.token, 2, 1, '6-10')).status).toBe(201);

    await insertSyntheticBall(1, 2, 1, 1, 4);
    await insertSyntheticBall(2, 2, 1, 2, 4);
    const before = baseState({ innings: 2, legalBalls: 2, runs: 8 });
    const after = { ...before, wickets: 10, status: 'innings_break' as const };
    const ball = syntheticBall(3, 2, 1, 3, 0);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, commentary_source)
         VALUES ($1, $2, $3, $4, $5, $6, 'sim')`,
        [MATCH_ID, 3, 2, 1, 3, JSON.stringify(ball)],
      );
      await client.query(
        'UPDATE matches SET status = $1, last_seq = 3, state = $2 WHERE id = $3',
        ['innings_break', JSON.stringify(after), MATCH_ID],
      );
      expect(await scoreOverIfEnded(client, MATCH_ID, before, after, ball)).toBe(true);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const { rows } = await pool.query<{ points: number }>(
      'SELECT points FROM predictions WHERE match_id = $1 AND user_id = $2',
      [MATCH_ID, user.id],
    );
    expect(rows[0].points).toBe(10);
  });

  it('ranks leaderboard by points then earliest first prediction', async () => {
    const first = await createUser('First');
    const second = await createUser('Second');
    await pool.query(
      `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket, points, created_at)
       VALUES ($1, $2, 1, 1, '0-5', 3, now() - interval '1 minute'),
              ($1, $3, 1, 2, '6-10', 3, now())`,
      [MATCH_ID, first.id, second.id],
    );
    const { body } = await api(`/api/matches/${MATCH_ID}/leaderboard`);
    expect(body.leaderboard.map((row: { userId: string }) => row.userId))
      .toEqual([first.id, second.id]);
    expect(body.leaderboard.map((row: { rank: number }) => row.rank)).toEqual([1, 2]);
  });
});
