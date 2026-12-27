import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { bus } from './bus.js';
import { config } from './config.js';
import { initDb, pool } from './db.js';

const RUN = `${process.pid}-${Date.now()}`;
const MATCH_ID = `test-auth-${RUN}`;
const ADMIN_EMAIL = `admin-${RUN}@example.test`;
const FAN_EMAIL = `fan-${RUN}@example.test`;
const LIMIT_EMAIL = `limit-${RUN}@example.test`;

let server: Server | undefined;
let base: string;
let dbInitialized = false;
const createdUserIds: string[] = [];

async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  });
  const body = await res.json();
  return { status: res.status, body, headers: res.headers };
}

async function signup(email: string, name: string, extra: Record<string, unknown> = {}) {
  const result = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'password123', name, ...extra }),
  });
  if (result.status === 201) createdUserIds.push(result.body.user.id);
  return result;
}

beforeAll(async () => {
  await initDb();
  dbInitialized = true;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, last_seq, state)
     VALUES ($1, 'Auth Test Match', 'Northern Falcons', 'Coastal Titans', 'live', 0, '{}'::jsonb)`,
    [MATCH_ID],
  );
  const listeningServer = createApp().listen(0);
  server = listeningServer;
  await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
  base = `http://127.0.0.1:${(listeningServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  const activeServer = server;
  if (activeServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      activeServer.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (dbInitialized) {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH_ID]);
    await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  }
  await pool.end();
});

describe('auth and /simulate', () => {
  it('signup ignores a role in the body and hashes the password', async () => {
    const result = await signup(FAN_EMAIL, 'Fan One', { role: 'admin' });
    expect(result.status).toBe(201);
    expect(result.body.user).toMatchObject({ email: FAN_EMAIL, name: 'Fan One', role: 'fan' });
    expect(result.body.user.password_hash).toBeUndefined();
    expect(result.body.token).toBeTruthy();

    const { rows } = await pool.query<{ role: string; password_hash: string }>(
      'SELECT role, password_hash FROM users WHERE email = $1', [FAN_EMAIL],
    );
    expect(rows[0].role).toBe('fan');
    expect(rows[0].password_hash).not.toBe('password123');
    expect(rows[0].password_hash.startsWith('$2')).toBe(true);

    const decoded = jwt.verify(result.body.token, config.jwtSecret);
    expect(decoded).toMatchObject({ sub: result.body.user.id });
    expect(Object.keys(decoded).sort()).toEqual(['exp', 'iat', 'sub']);
    expect((decoded as { exp: number }).exp - (decoded as { iat: number }).iat).toBe(7 * 24 * 3600);

    const duplicate = await signup(FAN_EMAIL, 'Fan Two');
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_EXISTS');

    const invalid = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'bad', password: 'short', name: '' }),
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('login returns a token and rejects bad credentials', async () => {
    const ok = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: FAN_EMAIL, password: 'password123' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ email: FAN_EMAIL, role: 'fan' });
    expect(ok.body.token).toBeTruthy();

    const bad = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: FAN_EMAIL, password: 'wrongpassword' }),
    });
    expect(bad.status).toBe(401);
  });

  it('rate-limits login', async () => {
    const created = await signup(LIMIT_EMAIL, 'Limit Fan');
    expect(created.status).toBe(201);
    let limited = false;
    for (let i = 0; i < 12; i++) {
      const result = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: LIMIT_EMAIL, password: i === 0 ? 'password123' : 'wrong' }),
      });
      if (result.status === 429) {
        expect(result.body.error.code).toBe('RATE_LIMITED');
        expect(Number(result.headers.get('retry-after'))).toBeGreaterThan(0);
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });

  it('enforces 401/403/409 and advances balls through the simulator path on /simulate', async () => {
    const fan = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: FAN_EMAIL, password: 'password123' }),
    });
    const fanToken = fan.body.token as string;

    const noToken = await api(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST', body: '{}',
    });
    expect(noToken.status).toBe(401);
    expect(noToken.body.error.code).toBe('UNAUTHORIZED');

    const badToken = await api(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST', body: '{}', headers: { authorization: 'Bearer not-a-jwt' },
    });
    expect(badToken.status).toBe(401);

    const forbidden = await api(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST', body: '{}', headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const admin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    expect(admin.status).toBe(200);
    const adminToken = admin.body.token as string;

    const events: number[] = [];
    const unsubscribe = bus.subscribe(MATCH_ID, (event) => {
      if (event.type === 'ball') events.push(event.ball.seq);
    });
    try {
      const simulated = await api(`/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST', body: JSON.stringify({ balls: 3 }),
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(simulated.status).toBe(200);
      expect(simulated.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3]);
      expect(simulated.body.lastSeq).toBe(3);
      expect(events).toEqual([1, 2, 3]);

      const badCount = await api(`/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST', body: JSON.stringify({ balls: 37 }),
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(badCount.status).toBe(400);

      const missing = await api('/api/matches/does-not-exist/simulate', {
        method: 'POST', body: '{}',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(missing.status).toBe(404);
    } finally {
      unsubscribe();
    }
  });

  it('reads the role from the DB, not the token', async () => {
    const fan = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: FAN_EMAIL, password: 'password123' }),
    });
    const token = fan.body.token as string;
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [fan.body.user.id]);
    try {
      const result = await api(`/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST', body: '{}', headers: { authorization: `Bearer ${token}` },
      });
      expect(result.status).toBe(200);
      expect(result.body.balls).toHaveLength(1);
    } finally {
      await pool.query("UPDATE users SET role = 'fan' WHERE id = $1", [fan.body.user.id]);
    }
  });
});
