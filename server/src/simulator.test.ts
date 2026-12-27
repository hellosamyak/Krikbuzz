import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { formatOvers, formatRunRate } from '@krikbuzz/shared';
import type { BallData } from '@krikbuzz/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { initDb, pool } from './db.js';
import { AdvisoryLock, advisoryKey } from './lock.js';
import { Simulator } from './simulator.js';
import { writeBall } from './writer.js';

const MATCH_ID = `test-sim-${process.pid}-${Date.now()}`;
let dbInitialized = false;

async function createTestMatch(id = MATCH_ID): Promise<void> {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)
     ON CONFLICT (id) DO UPDATE SET last_seq = 0, state = '{}'::jsonb`,
    [id],
  );
  await pool.query('DELETE FROM balls WHERE match_id = $1', [id]);
}

async function lastSeq(id = MATCH_ID): Promise<number> {
  const { rows } = await pool.query<{ last_seq: string }>(
    'SELECT last_seq FROM matches WHERE id = $1', [id],
  );
  return Number(rows[0].last_seq);
}

async function readBalls(id = MATCH_ID): Promise<BallData[]> {
  const { rows } = await pool.query<{ data: BallData }>(
    'SELECT data FROM balls WHERE match_id = $1 ORDER BY seq ASC', [id],
  );
  return rows.map((r) => r.data);
}

function assertBallsConsistent(balls: BallData[], startSeq = 1): void {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let innings = balls[0].innings;
  balls.forEach((ball, i) => {
    expect(ball.seq).toBe(startSeq + i);
    if (ball.innings !== innings) {
      innings = ball.innings;
      runs = 0;
      wickets = 0;
      legalBalls = 0;
    }
    expect(ball.over).toBe(Math.floor(legalBalls / 6) + 1);
    expect(ball.ball).toBe((legalBalls % 6) + 1);
    expect(ball.score.runs).toBe(runs + ball.runs.bat + ball.runs.extras);
    runs += ball.runs.bat + ball.runs.extras;
    wickets += ball.wicket ? 1 : 0;
    legalBalls += ball.legal ? 1 : 0;
    expect(ball.score.wickets).toBe(wickets);
    expect(ball.score.overs).toBe(formatOvers(legalBalls));
    expect(ball.score.runRate).toBe(formatRunRate(runs, legalBalls));
  });
}

async function waitForSeq(target: number, id = MATCH_ID): Promise<void> {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await lastSeq(id) >= target) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for seq ${target}`);
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
});

describe('simulator persistence', () => {
  it('grows balls with contiguous seqs and consistent scores', async () => {
    await createTestMatch();
    const sim = new Simulator(MATCH_ID, 20);
    sim.start();
    try {
      await waitForSeq(15);
    } finally {
      await sim.stop();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    const balls = await readBalls();
    expect(balls.length).toBeGreaterThanOrEqual(15);
    expect(await lastSeq()).toBe(balls.length);
    assertBallsConsistent(balls);
  });

  it('resumes mid-over after restart with no gaps or duplicates', async () => {
    await createTestMatch();
    const published: BallData[] = [];
    await writeBall(MATCH_ID, (ball) => published.push(ball));
    await writeBall(MATCH_ID, (ball) => published.push(ball));
    await writeBall(MATCH_ID, (ball) => published.push(ball));
    expect(published.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(await lastSeq()).toBe(3);

    const restarted = new Simulator(MATCH_ID, 20);
    restarted.start();
    try {
      await waitForSeq(10);
    } finally {
      await restarted.stop();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    const balls = await readBalls();
    expect(await lastSeq()).toBe(balls.length);
    assertBallsConsistent(balls);
    const { rows } = await pool.query<{ state: { sim?: { rngState: number }; legalBalls: number } }>(
      'SELECT state FROM matches WHERE id = $1', [MATCH_ID],
    );
    expect(rows[0].state.sim?.rngState).toEqual(expect.any(Number));
    expect(rows[0].state.legalBalls).toBe(balls.filter((b) => b.legal).length);
  });

  it('grants the advisory lock to only one holder at a time', async () => {
    const key = advisoryKey(`test-lock-${process.pid}-${Date.now()}`);
    const first = new AdvisoryLock(key);
    const second = new AdvisoryLock(key);
    expect(await first.acquire()).toBe(true);
    expect(await second.acquire()).toBe(false);
    await first.release();
    expect(await second.acquire()).toBe(true);
    await second.release();
  });
});

describe('matches REST', () => {
  let server: Server | undefined;
  let base: string;

  beforeAll(async () => {
    await createTestMatch();
    await writeBall(MATCH_ID);
    await writeBall(MATCH_ID);
    await writeBall(MATCH_ID);
    const listeningServer = createApp().listen(0);
    server = listeningServer;
    await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
    base = `http://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    const activeServer = server;
    if (!activeServer?.listening) return;
    await new Promise<void>((resolve, reject) => {
      activeServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/matches lists matches', async () => {
    const res = await fetch(`${base}/api/matches`);
    expect(res.status).toBe(200);
    const body = await res.json() as { matches: Array<{ id: string; lastSeq: number; source: string }> };
    expect(body.matches).toContainEqual(expect.objectContaining({
      id: MATCH_ID,
      lastSeq: 3,
      source: 'demo',
    }));
  });

  it('GET /api/matches/:id returns snapshot, state, openPrediction, lastSeq and recentBalls', async () => {
    const res = await fetch(`${base}/api/matches/${MATCH_ID}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.match.id).toBe(MATCH_ID);
    expect(body.lastSeq).toBe(3);
    expect(body.recentBalls).toHaveLength(3);
    expect(body.recentBalls.map((b: BallData) => b.seq)).toEqual([1, 2, 3]);
    expect(body.state.innings).toBe(1);
    expect(body.openPrediction).toEqual({ innings: 1, over: 2 });
  });

  it('GET /api/matches/:id/balls?since returns all later balls ascending', async () => {
    const res = await fetch(`${base}/api/matches/${MATCH_ID}/balls?since=1`);
    expect(res.status).toBe(200);
    const body = await res.json() as { balls: BallData[] };
    expect(body.balls.map((b) => b.seq)).toEqual([2, 3]);

    const empty = await fetch(`${base}/api/matches/${MATCH_ID}/balls?since=99`);
    expect((await empty.json() as { balls: BallData[] }).balls).toEqual([]);
  });

  it('returns error envelopes for unknown match and invalid since', async () => {
    const missing = await fetch(`${base}/api/matches/does-not-exist`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'Match not found' },
    });

    const bad = await fetch(`${base}/api/matches/${MATCH_ID}/balls?since=-1`);
    expect(bad.status).toBe(400);
    expect((await bad.json() as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
  });
});

afterAll(async () => {
  if (dbInitialized) {
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  }
  await pool.end();
});
