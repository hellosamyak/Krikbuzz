import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { bus } from './bus.js';
import { initDb, pool } from './db.js';
import type { LlmClient } from './llm.js';

const RUN = `${process.pid}-${Date.now()}`;
const MATCH_ID = `test-chat-${RUN}`;
const userIds: string[] = [];
const chatEvents: Array<{ id: string; matchId: string; name: string; text: string; at: string }> = [];

let server: Server | undefined;
let base: string;
let unsubscribe: (() => void) | undefined;
let dbInitialized = false;
let moderationCalls = 0;

const fakeLlm: LlmClient = async (messages, options) => {
  moderationCalls += 1;
  expect(options).toEqual({ json: true, timeoutMs: 2000, priority: 'moderation' });
  return { abusive: messages.at(-1)?.content.includes('LLM_BLOCK') ?? false };
};

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

async function createUser(name: string): Promise<{ token: string; id: string }> {
  const result = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({
      email: `${name}-${RUN}@example.test`,
      password: 'password123',
      name,
    }),
  });
  expect(result.status).toBe(201);
  userIds.push(result.body.user.id);
  return { token: result.body.token, id: result.body.user.id };
}

async function sendChat(token: string, text: string) {
  return api(`/api/matches/${MATCH_ID}/chat`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ text }),
  });
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Chat Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)`,
    [MATCH_ID],
  );
  const listeningServer = createApp({ chatLlm: fakeLlm }).listen(0);
  server = listeningServer;
  await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
  base = `http://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
  unsubscribe = bus.subscribe(MATCH_ID, (event) => {
    if (event.type === 'chat') chatEvents.push(event);
  });
});

beforeEach(() => {
  moderationCalls = 0;
  chatEvents.length = 0;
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
    await pool.query('DELETE FROM chat WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
    if (userIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
  }
  await pool.end();
});

describe('chat', () => {
  it('trims, stores, and publishes an accepted message after fake moderation', async () => {
    const user = await createUser('ChatFan');
    const result = await sendChat(user.token, '  Great spell from the bowler!  ');

    expect(result.status).toBe(201);
    expect(result.body.chat).toMatchObject({
      name: 'ChatFan',
      text: 'Great spell from the bowler!',
    });
    expect(result.body.chat.id).toBeTruthy();
    expect(chatEvents).toEqual([{ type: 'chat', matchId: MATCH_ID, ...result.body.chat }]);
    expect(moderationCalls).toBe(1);
    const { rows } = await pool.query<{ text: string; user_id: string }>(
      'SELECT text, user_id FROM chat WHERE match_id = $1',
      [MATCH_ID],
    );
    expect(rows).toEqual([{ text: 'Great spell from the bowler!', user_id: user.id }]);
  });

  it('lets guests read recent match chat in chronological order', async () => {
    const user = await createUser('ReaderFan');
    await sendChat(user.token, 'First message');
    await sendChat(user.token, 'Second message');

    const result = await api(`/api/matches/${MATCH_ID}/chat`);

    expect(result.status).toBe(200);
    expect(result.body.chats.slice(-2).map((message: { text: string }) => message.text))
      .toEqual(['First message', 'Second message']);
  });

  it('rejects LLM-moderated abusive messages without storing or publishing them', async () => {
    const user = await createUser('AbusiveFan');
    const result = await sendChat(user.token, 'LLM_BLOCK this message');

    expect(result.status).toBe(422);
    expect(result.body.error.code).toBe('ABUSIVE_CONTENT');
    expect(moderationCalls).toBe(1);
    expect(chatEvents).toHaveLength(0);
    const { rows } = await pool.query(
      'SELECT id FROM chat WHERE match_id = $1 AND user_id = $2',
      [MATCH_ID, user.id],
    );
    expect(rows).toHaveLength(0);
  });

  it('allows five messages per ten seconds and rejects the sixth with Retry-After', async () => {
    const user = await createUser('LimitedFan');
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) => sendChat(user.token, `Message ${index + 1}`)),
    );

    expect(results.map((result) => result.status).sort()).toEqual([201, 201, 201, 201, 201, 429]);
    const limited = results.find((result) => result.status === 429)!;
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(moderationCalls).toBe(5);
    expect(chatEvents).toHaveLength(5);
  });
});
