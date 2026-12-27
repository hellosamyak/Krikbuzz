import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BallData } from '@krikbuzz/shared';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { bus, type BusEvent } from './bus.js';
import { initDb, pool } from './db.js';
import {
  computeInningsHighlights,
  configureInningsSummaryClient,
  inningsSummaryQueue,
  readInningsSummaries,
  validSummaryLine,
} from './inningsSummary.js';
import { configureCommentaryClient } from './commentary.js';
import type { LlmClient } from './llm.js';
import { attachWs } from './ws.js';
import { writeBall } from './writer.js';

const MATCH_ID = `test-summary-${process.pid}-${Date.now()}`;
let server: Server | undefined;
let wsHub: { close(): Promise<void> } | undefined;
let wsBase: string;
let dbInitialized = false;
let unsubscribeBus: (() => void) | undefined;
const published: BusEvent[] = [];

function makeBall(seq: number, batter: string, bat: number, bowler: string, wicket: BallData['wicket'] = null): BallData {
  return {
    type: 'ball',
    seq,
    matchId: 'test',
    innings: 1,
    over: 1,
    ball: seq,
    batter,
    nonStriker: 'Other',
    bowler,
    runs: { bat, extras: 0 },
    extraType: null,
    wicket,
    legal: true,
    score: { runs: bat, wickets: wicket ? 1 : 0, overs: '0.1', runRate: bat * 6, target: null },
    commentary: '',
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
    close(): void { ws.close(); },
  };
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Summary Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)
     ON CONFLICT (id) DO UPDATE SET last_seq = 0, state = '{}'::jsonb`,
    [MATCH_ID],
  );
  await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM innings_summaries WHERE match_id = $1', [MATCH_ID]);
  configureCommentaryClient(async () => []);
  configureInningsSummaryClient(async () => { throw new Error('LLM unavailable'); });
  unsubscribeBus = bus.subscribe(MATCH_ID, (event) => {
    if (event.type === 'innings_summary') published.push(event);
  });
  const listeningServer = createApp().listen(0);
  server = listeningServer;
  await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
  wsHub = attachWs(listeningServer);
  wsBase = `ws://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  unsubscribeBus?.();
  await wsHub?.close();
  const activeServer = server;
  if (activeServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      activeServer.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (dbInitialized) {
    await pool.query('DELETE FROM innings_summaries WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  }
  await pool.end();
});

describe('innings summary', () => {
  it('computes three highlights from stored balls and applies the number check', () => {
    const balls = [
      makeBall(1, 'Aarav Mehta', 4, 'Vikram Shore'),
      makeBall(2, 'Aarav Mehta', 6, 'Vikram Shore'),
      makeBall(3, 'Rohan Vale', 2, 'Vikram Shore', { kind: 'bowled', player: 'Rohan Vale' }),
      makeBall(4, 'Dev Kiran', 0, 'Aditya Reef'),
      makeBall(5, 'Dev Kiran', 1, 'Aditya Reef'),
      makeBall(6, 'Dev Kiran', 4, 'Aditya Reef'),
    ];
    const { highlights, allowed } = computeInningsHighlights(balls);
    expect(highlights).toEqual([
      'Innings 1: 17/1 in 1.0 overs, run rate 17.00.',
      'Aarav Mehta top-scored with 10 runs from 2 balls.',
      'Vikram Shore took 1 wicket for 12 runs.',
    ]);
    expect(validSummaryLine('Aarav Mehta made 10 runs off 2 balls', allowed)).toBe(true);
    expect(validSummaryLine('Aarav Mehta made 500 runs', allowed)).toBe(false);
    expect(validSummaryLine('Aarav Mehta made twenty runs', allowed)).toBe(false);
    expect(validSummaryLine('Aarav Mehta made 10 runs and hit six massive boundaries', allowed)).toBe(false);
  });

  it('stores and publishes a template at innings end, upgrades once with valid AI lines, and never repeats', async () => {
    let llmCalls = 0;
    let invalidResponse = true;
    const fakeLlm: LlmClient = async (messages) => {
      llmCalls += 1;
      if (invalidResponse) {
        return [
          { id: 1, line: 'Innings 1: 148/6 in 20.0 overs, run rate 7.40.' },
          { id: 2, line: 'Someone top-scored with 500 runs.' },
          { id: 3, line: 'A bowler took 3 wickets for 24 runs.' },
        ];
      }
      const input = JSON.parse(messages[1].content) as Array<{ id: number; text: string }>;
      return input.map(({ id, text }) => ({
        id,
        line: text
          .replace('run rate', 'RR')
          .replace('top-scored with', 'made')
          .replace('took', 'claimed'),
      }));
    };
    configureInningsSummaryClient(fakeLlm);

    // Drive to the last over before innings end, then attach a WS client for live delivery.
    let state;
    for (let i = 0; i < 200; i += 1) {
      state = (await writeBall(MATCH_ID))?.state;
      if (!state || state.status !== 'live' || state.legalBalls >= 118) break;
    }
    expect(state?.status).toBe('live');

    const client = listenFor(`${wsBase}/ws?matchId=${MATCH_ID}`);
    try {
      await client.waitFor((raw) => JSON.parse(raw).type === 'synced');
      while (state?.status === 'live') {
        state = (await writeBall(MATCH_ID))?.state;
        expect(state).toBeTruthy();
      }
      const raw = await client.waitFor((message) => JSON.parse(message).type === 'innings_summary');
      const wsSummary = JSON.parse(raw) as Record<string, unknown>;
      expect(wsSummary).toMatchObject({ type: 'innings_summary', innings: 1, source: 'template' });
      expect(wsSummary.highlights).toHaveLength(3);
      expect(wsSummary).not.toHaveProperty('seq');
    } finally {
      client.close();
    }
    await inningsSummaryQueue.flush();

    const stored = await readInningsSummaries(MATCH_ID);
    expect(stored).toHaveLength(1);
    expect(stored[0].source).toBe('template');
    expect(stored[0].highlights).toHaveLength(3);
    expect(published.filter((event) => event.type === 'innings_summary' && event.source === 'template')).toHaveLength(1);

    // Invalid numbers in the LLM response must keep the template.
    inningsSummaryQueue.enqueue(MATCH_ID, 1);
    await inningsSummaryQueue.flush();
    expect((await readInningsSummaries(MATCH_ID))[0].source).toBe('template');
    expect(published.filter((event) => event.type === 'innings_summary' && event.source === 'ai')).toHaveLength(0);

    // Valid rephrases upgrade the stored row and publish once.
    invalidResponse = false;
    inningsSummaryQueue.enqueue(MATCH_ID, 1);
    await inningsSummaryQueue.flush();
    const upgraded = (await readInningsSummaries(MATCH_ID))[0];
    expect(upgraded.source).toBe('ai');
    expect(upgraded.highlights[0]).toContain('RR');
    expect(published.filter((event) => event.type === 'innings_summary' && event.source === 'ai')).toHaveLength(1);

    const callsAfterUpgrade = llmCalls;
    inningsSummaryQueue.enqueue(MATCH_ID, 1);
    await inningsSummaryQueue.flush();
    expect(llmCalls).toBe(callsAfterUpgrade);
    expect(published.filter((event) => event.type === 'innings_summary')).toHaveLength(2);

    const snapshot = await fetch(`${wsBase.replace('ws://', 'http://')}/api/matches/${MATCH_ID}`);
    expect(snapshot.status).toBe(200);
    const body = await snapshot.json() as { summaries: typeof stored };
    expect(body.summaries).toEqual([upgraded]);
  }, 20_000);
});
