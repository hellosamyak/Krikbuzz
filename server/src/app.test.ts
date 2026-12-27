import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';

let server: Server | undefined;
let base: string;

beforeAll(async () => {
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

describe('api', () => {
  it('GET /api/health returns ok', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('returns error envelope for invalid JSON', async () => {
    const res = await fetch(`${base}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: 'BAD_JSON', message: 'Invalid JSON body' },
    });
  });
});
