import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BallData, MatchState } from '@krikbuzz/shared';
import { createInitialState } from '@krikbuzz/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

let server: Server;
let base: string;
let unsubscribe: () => void;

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

async function insertSyntheticBall(
  seq: number,
  innings: number,
  over: number,
  ball: number,
  runs: number,
): Promise<void> {
  const ballData = {
    type: 'ball',
    seq,
    matchId: MATCH_ID,
    innings,
    over,
    ball,
    runs: { bat: runs - 1, extras: 1 },
    score: { runs, wickets: 0, overs: '0.0', runRate: 0, target: null },
  };
  await pool.query(
    `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, data, commentary_source)
     VALUES ($1, $2, $3, $4, $5, $6, 'sim')`,
    [MATCH_ID, seq, innings, over, ball, JSON.stringify(ballData)],
  );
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
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Predictions Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)`,
    [MATCH_ID],
  );
  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  unsubscribe = bus.subscribe(MATCH_ID, (event) => {
    if (event.type === 'leaderboard') leaderEvents.push(event);
  });
});

afterAll(async () => {
  unsubscribe();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  if (userIds.length > 0) {
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  }
  await pool.end();
});

describe('predictions', () => {
  it('locks at the first delivery of an over, rejects double submits and scores correctly', async () => {
    const a = await createUser('Alice');
    const b = await createUser('Bob');
    const c = await createUser('Carol');
    const predict = (token: string, innings: number, over: number, bucket: string) => api(
      `/api/matches/${MATCH_ID}/predictions`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ innings, over, bucket }) },
    );

    const snapshot = await api(`/api/matches/${MATCH_ID}`);
    expect(snapshot.body.openPrediction).toEqual({ innings: 1, over: 2 });

    const first = await predict(a.token, 1, 2, '0-5');
    expect(first.status).toBe(201);

    const parallel = await Promise.all([
      predict(b.token, 1, 2, '6-10'),
      predict(b.token, 1, 2, '6-10'),
    ]);
    expect(parallel.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(parallel.find((r) => r.status === 409)?.body.error.code).toBe('DUPLICATE');

    const notOpen = await predict(c.token, 1, 1, '11+');
    expect(notOpen.status).toBe(409);
    expect(notOpen.body.error.code).toBe('LOCKED');

    for (let i = 0; i < 6; i++) await writeBall(MATCH_ID);
    expect((await api(`/api/matches/${MATCH_ID}`)).body.openPrediction)
      .toEqual({ innings: 1, over: 2 });

    await writeBall(MATCH_ID);
    const locked = await predict(c.token, 1, 2, '11+');
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('LOCKED');

    for (let i = 0; i < 5; i++) await writeBall(MATCH_ID);
    const actual = bucketForRuns(await overRuns(1, 2));
    const { rows } = await pool.query<{ user_id: string; points: number }>(
      'SELECT user_id, points FROM predictions WHERE match_id = $1 AND innings = 1 AND over_no = 2',
      [MATCH_ID],
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.user_id === a.id)?.points).toBe(pointsFor(actual, '0-5'));
    expect(rows.find((r) => r.user_id === b.id)?.points).toBe(pointsFor(actual, '6-10'));

    const leaderboard = await api(`/api/matches/${MATCH_ID}/leaderboard`);
    expect(leaderboard.status).toBe(200);
    expect(leaderboard.body.leaderboard.length).toBe(2);
    expect(leaderboard.body.leaderboard[0]).toMatchObject({ rank: 1 });
    expect(leaderEvents.length).toBeGreaterThan(0);
    expect(leaderEvents.at(-1)?.top).toEqual(leaderboard.body.leaderboard.slice(0, 10));
  });

  it('scores exact, adjacent and miss buckets on over completion and is idempotent', async () => {
    const exact = await createUser('Exact');
    const adjacent = await createUser('Adjacent');
    const miss = await createUser('Miss');
    const predict = (token: string, bucket: string) => api(
      `/api/matches/${MATCH_ID}/predictions`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ innings: 1, over: 1, bucket }) },
    );

    await pool.query(
      'UPDATE matches SET state = $1, last_seq = 5 WHERE id = $2',
      [JSON.stringify(baseState({ legalBalls: 5 })), MATCH_ID],
    );
    for (let i = 1; i <= 5; i++) await insertSyntheticBall(i, 1, 1, i, 3);

    expect((await predict(exact.token, '11+')).status).toBe(409);

    await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
    expect((await predict(exact.token, '11+')).status).toBe(201);
    expect((await predict(adjacent.token, '6-10')).status).toBe(201);
    expect((await predict(miss.token, '0-5')).status).toBe(201);

    await writeBall(MATCH_ID);
    expect(await overRuns(1, 1)).toBeGreaterThanOrEqual(15);
    const { rows } = await pool.query<{ user_id: string; points: number }>(
      'SELECT user_id, points FROM predictions WHERE match_id = $1 AND innings = 1 AND over_no = 1',
      [MATCH_ID],
    );
    expect(rows.find((r) => r.user_id === exact.id)?.points).toBe(10);
    expect(rows.find((r) => r.user_id === adjacent.id)?.points).toBe(3);
    expect(rows.find((r) => r.user_id === miss.id)?.points).toBe(0);

    const client = await pool.connect();
    try {
      const ball: BallData = {
        type: 'ball', seq: 6, matchId: MATCH_ID, innings: 1, over: 1, ball: 6,
        batter: 'Batter', nonStriker: 'NonStriker', bowler: 'Bowler',
        runs: { bat: 0, extras: 0 }, extraType: null, wicket: null, legal: true,
        score: { runs: 18, wickets: 0, overs: '1.0', runRate: 18, target: null },
        commentary: '',
      };
      const before = baseState({ legalBalls: 5 });
      const after = baseState({ legalBalls: 6 });
      expect(await scoreOverIfEnded(client, MATCH_ID, before, after, ball)).toBe(false);
    } finally {
      client.release();
    }
  });

  it('scores an over cut short by innings end on runs made', async () => {
    const user = await createUser('ShortOver');
    await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query(
      'UPDATE matches SET state = $1, last_seq = 2 WHERE id = $2',
      [JSON.stringify(baseState({ legalBalls: 2 })), MATCH_ID],
    );
    await insertSyntheticBall(1, 1, 1, 1, 4);
    await insertSyntheticBall(2, 1, 1, 2, 4);

    const response = await api(`/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${user.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(response.status).toBe(201);

    const client = await pool.connect();
    try {
      const ball: BallData = {
        type: 'ball', seq: 3, matchId: MATCH_ID, innings: 1, over: 1, ball: 3,
        batter: 'Batter', nonStriker: 'NonStriker', bowler: 'Bowler',
        runs: { bat: 0, extras: 0 }, extraType: null, wicket: null, legal: true,
        score: { runs: 8, wickets: 10, overs: '0.2', runRate: 24, target: null },
        commentary: '',
      };
      const before = baseState({ legalBalls: 2 });
      const after = baseState({ legalBalls: 2, wickets: 10, status: 'innings_break' });
      expect(await scoreOverIfEnded(client, MATCH_ID, before, after, ball)).toBe(true);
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
    await pool.query('DELETE FROM predictions WHERE match_id = $1', [MATCH_ID]);
    await pool.query(
      `INSERT INTO predictions (match_id, user_id, innings, over_no, bucket, points, created_at)
       VALUES ($1, $2, 1, 1, '0-5', 3, now() - interval '1 minute'),
              ($1, $3, 1, 2, '6-10', 3, now())`,
      [MATCH_ID, first.id, second.id],
    );
    const { body } = await api(`/api/matches/${MATCH_ID}/leaderboard`);
    expect(body.leaderboard.map((r: { userId: string }) => r.userId))
      .toEqual([first.id, second.id]);
    expect(body.leaderboard.map((r: { rank: number }) => r.rank)).toEqual([1, 2]);
  });
});
