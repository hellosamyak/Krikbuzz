import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BallData } from '@krikbuzz/shared';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureInningsSummaryClient } from './inningsSummary.js';
import { createApp } from './app.js';
import { bus } from './bus.js';
import { initDb, pool } from './db.js';
import { Simulator } from './simulator.js';
import { attachWs } from './ws.js';
import { writeBall } from './writer.js';

const MATCH_ID = `test-ws-${process.pid}-${Date.now()}`;
let server: Server | undefined;
let wsHub: { close(): Promise<void> } | undefined;
let wsBase: string;
let sim: Simulator | null = null;
let dbInitialized = false;

async function lastSeq(): Promise<number> {
  const { rows } = await pool.query<{ last_seq: string }>(
    'SELECT last_seq FROM matches WHERE id = $1', [MATCH_ID],
  );
  return Number(rows[0].last_seq);
}

function wsUrl(since?: number): string {
  const query = since === undefined ? `matchId=${MATCH_ID}` : `matchId=${MATCH_ID}&since=${since}`;
  return `${wsBase}/ws?${query}`;
}

async function stopSim(): Promise<void> {
  const activeSim = sim;
  await activeSim?.stop();
  if (sim === activeSim) sim = null;
}

async function collect(url: string, durationMs: number) {
  const ws = new WebSocket(url);
  const messages: Array<Record<string, unknown>> = [];
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => {
      setTimeout(() => {
        ws.close();
        resolve();
      }, durationMs);
    });
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    ws.on('error', reject);
  });
  return {
    messages,
    balls: messages.filter((m) => m.type === 'ball') as unknown as BallData[],
    synced: messages.filter((m) => m.type === 'synced') as Array<{ lastSeq: number }>,
  };
}

function listenFor(url: string) {
  const ws = new WebSocket(url);
  const messages: string[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    messages.push(raw.toString());
    for (const wake of waiters.splice(0)) wake();
  });
  return {
    ws,
    messages,
    async waitFor(predicate: (raw: string) => boolean, timeoutMs = 5000): Promise<string> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = messages.find(predicate);
        if (found !== undefined) return found;
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
      throw new Error('Timed out waiting for WS message');
    },
    close(): void {
      ws.close();
    },
  };
}

function assertContiguous(seqs: number[], startSeq: number): void {
  expect(seqs.length).toBeGreaterThan(0);
  expect(new Set(seqs).size).toBe(seqs.length);
  expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => startSeq + i));
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
  configureInningsSummaryClient(async () => []);
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'WS Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)
     ON CONFLICT (id) DO UPDATE SET last_seq = 0, state = '{}'::jsonb`,
    [MATCH_ID],
  );
  await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
  const listeningServer = createApp().listen(0);
  server = listeningServer;
  await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
  wsHub = attachWs(listeningServer);
  wsBase = `ws://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await stopSim();
  await wsHub?.close();
  const activeServer = server;
  if (activeServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      activeServer.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (dbInitialized) {
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  }
  await pool.end();
});

describe('ws hub', () => {
  it('reconnect with since after a 10-second drop gives contiguous seqs and no duplicates', async () => {
    sim = new Simulator(MATCH_ID, 25);
    sim.start();
    const first = await collect(wsUrl(0), 400);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    const since = first.balls[first.balls.length - 1].seq;
    const second = await collect(wsUrl(since), 400);
    await stopSim();

    expect(first.synced).toHaveLength(1);
    expect(second.synced).toHaveLength(1);
    expect(second.synced[0].lastSeq).toBeGreaterThanOrEqual(since);
    assertContiguous([...first.balls, ...second.balls].map((b) => b.seq), 1);
    const syncedIdx = second.messages.findIndex((m) => m.type === 'synced');
    expect(syncedIdx).toBeGreaterThan(0);
    expect(second.messages.slice(0, syncedIdx)
      .filter((m) => m.type === 'ball')
      .every((m) => (m.seq as number) <= second.synced[0].lastSeq)).toBe(true);
    expect(second.messages.slice(syncedIdx + 1)
      .filter((m) => m.type === 'ball')
      .every((m) => (m.seq as number) > second.synced[0].lastSeq)).toBe(true);
  }, 15_000);

  it('connecting while balls are being written gives contiguous seqs and no duplicates', async () => {
    sim = new Simulator(MATCH_ID, 25);
    sim.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const current = await lastSeq();
    const since = Math.max(0, current - 2);
    const result = await collect(wsUrl(since), 400);
    await stopSim();

    expect(result.synced).toHaveLength(1);
    expect(result.synced[0].lastSeq).toBeGreaterThanOrEqual(since);
    assertContiguous(result.balls.map((b) => b.seq), since + 1);
    const syncedIdx = result.messages.findIndex((m) => m.type === 'synced');
    expect(syncedIdx).toBeGreaterThanOrEqual(0);
    expect(result.messages.slice(0, syncedIdx)
      .filter((m) => m.type === 'ball')
      .every((m) => (m.seq as number) <= result.synced[0].lastSeq)).toBe(true);
  });

  it('fills gaps from the DB when a live ball arrives ahead of lastSent', async () => {
    await stopSim();
    const since = await lastSeq();
    const client = listenFor(wsUrl(since));
    try {
      await client.waitFor((raw) => JSON.parse(raw).type === 'synced');

      await writeBall(MATCH_ID);
      const second = await writeBall(MATCH_ID, (ball) => {
        bus.publish({ type: 'ball', matchId: MATCH_ID, ball, at: Date.now() });
      });
      expect(second?.ball.seq).toBe(since + 2);

      await client.waitFor((raw) => JSON.parse(raw).seq === since + 2);
      const seqs = client.messages
        .map((raw) => JSON.parse(raw))
        .filter((m) => m.type === 'ball')
        .map((m) => m.seq);
      assertContiguous(seqs, since + 1);
    } finally {
      client.close();
    }
  });

  it('stringifies once per live event for all sockets in the room', async () => {
    await stopSim();
    const since = await lastSeq();
    const a = listenFor(wsUrl(since));
    const b = listenFor(wsUrl(since));
    try {
      await Promise.all([
        a.waitFor((raw) => JSON.parse(raw).type === 'synced'),
        b.waitFor((raw) => JSON.parse(raw).type === 'synced'),
      ]);
      await writeBall(MATCH_ID, (ball) => {
        bus.publish({ type: 'ball', matchId: MATCH_ID, ball, at: Date.now() });
      });
      const [rawA, rawB] = await Promise.all([
        a.waitFor((raw) => JSON.parse(raw).seq === since + 1),
        b.waitFor((raw) => JSON.parse(raw).seq === since + 1),
      ]);
      expect(rawA).toBe(rawB);
      expect(JSON.parse(rawA)).toMatchObject({ type: 'ball', seq: since + 1 });
    } finally {
      a.close();
      b.close();
    }
  });

  it('sends leaderboard events to match sockets', async () => {
    await stopSim();
    const since = await lastSeq();
    const client = listenFor(wsUrl(since));
    const top = [{ rank: 1, userId: 'user-1', name: 'Fan', points: 10, correct: 1 }];
    try {
      await client.waitFor((raw) => JSON.parse(raw).type === 'synced');
      bus.publish({ type: 'leaderboard', matchId: MATCH_ID, top });
      const raw = await client.waitFor((message) => JSON.parse(message).type === 'leaderboard');
      expect(JSON.parse(raw)).toEqual({ type: 'leaderboard', top });
    } finally {
      client.close();
    }
  });
});
