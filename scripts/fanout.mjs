import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MATCH_ID = process.env.MATCH_ID ?? 'demo';
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const args = process.argv.slice(2);
const EXISTING_A = process.env.FANOUT_URL_A ?? args[0];
const EXISTING_B = process.env.FANOUT_URL_B ?? args[1];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(base, path, { method = 'GET', token, body, expected } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    signal: AbortSignal.timeout(20_000),
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`${method} ${path} returned non-JSON (${response.status})`);
  }
  if (expected !== undefined) {
    const allowed = Array.isArray(expected) ? expected : [expected];
    assert(
      allowed.includes(response.status),
      `${method} ${path}: expected ${expected}, received ${response.status}: ${JSON.stringify(data)}`,
    );
  }
  return { status: response.status, body: data, headers: response.headers };
}

function startInstance(name, port) {
  const child = spawn(process.execPath, [
    '--env-file-if-exists=.env.example',
    '--env-file-if-exists=.env',
    'server/dist/index.js',
  ], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), REDIS_URL },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const instance = {
    name,
    port,
    base: `http://127.0.0.1:${port}`,
    logs: '',
    exited: undefined,
    child,
  };
  const capture = (chunk) => {
    instance.logs += chunk.toString();
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('exit', (code) => {
    instance.exited = code ?? 1;
  });
  return instance;
}

async function waitForHealth(instance, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (instance.exited !== undefined) {
      throw new Error(`${instance.name} exited (${instance.exited}):\n${instance.logs}`);
    }
    try {
      const response = await fetch(`${instance.base}/api/health`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await sleep(150);
  }
  throw new Error(`${instance.name} did not become healthy:\n${instance.logs}`);
}

async function waitForSingleSimulator(instances, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const active = instances.filter((instance) => instance.logs.includes('simulator active'));
    const inactive = instances.filter((instance) => instance.logs.includes('simulator inactive'));
    if (active.length === 1 && inactive.length === 1) return;
    if (instances.some((instance) => instance.exited !== undefined)) break;
    await sleep(100);
  }
  throw new Error(
    `Expected exactly one active simulator; logs:\n${instances
      .map((instance) => `--- ${instance.name} ---\n${instance.logs}`)
      .join('\n')}`,
  );
}

async function stopInstance(instance) {
  if (instance.exited !== undefined) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(instance.child.pid), '/t', '/f'], { stdio: 'ignore' });
      } else {
        instance.child.kill('SIGKILL');
      }
      resolve();
    }, 3_000);
    instance.child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    instance.child.kill('SIGTERM');
  });
}

function connectClient(baseUrl, since) {
  const url = new URL('/ws', baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('matchId', MATCH_ID);
  url.searchParams.set('since', String(since));

  const ws = new WebSocket(url);
  const messages = [];
  const waiters = new Set();
  let synced = false;
  let closed = false;

  const notify = () => {
    for (const wake of [...waiters]) wake();
  };

  ws.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    messages.push(message);
    if (message.type === 'synced') synced = true;
    notify();
  });
  ws.on('close', () => {
    closed = true;
    notify();
  });

  async function waitFor(predicate, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = messages.find(predicate);
      if (found) return found;
      if (closed) throw new Error(`WebSocket ${baseUrl} closed before expected message`);
      await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          waiters.delete(wake);
          resolve();
        }, Math.min(100, Math.max(1, deadline - Date.now())));
        const wake = () => {
          clearTimeout(timeout);
          waiters.delete(wake);
          resolve();
        };
        waiters.add(wake);
      });
    }
    throw new Error(`WebSocket ${baseUrl} timed out waiting for message`);
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`WebSocket ${baseUrl} timed out waiting for synced`));
    }, 15_000);
    ws.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    ws.once('close', () => {
      clearTimeout(timer);
      if (!synced) reject(new Error(`WebSocket ${baseUrl} closed before synced`));
    });
    (async () => {
      try {
        await waitFor((message) => message.type === 'synced', 15_000);
        clearTimeout(timer);
        resolve({
          baseUrl,
          messages,
          waitFor,
          close() {
            if (!closed) ws.close();
          },
        });
      } catch (error) {
        clearTimeout(timer);
        ws.close();
        reject(error);
      }
    })();
  });
}

function assertClientState(client, baseline) {
  const balls = client.messages.filter((message) => message.type === 'ball');
  const seqs = balls.map((ball) => ball.seq);
  assert(seqs.length >= 3, `${client.baseUrl} received too few balls (${seqs.length})`);
  assert(new Set(seqs).size === seqs.length, `${client.baseUrl} received duplicate ball seqs`);
  assert(seqs[0] === baseline + 1, `${client.baseUrl} did not start at the first ball after baseline`);
  for (let i = 1; i < seqs.length; i += 1) {
    assert(
      seqs[i] === seqs[i - 1] + 1,
      `${client.baseUrl} ball seqs are not contiguous: ${seqs.join(',')}`,
    );
  }
  const chats = client.messages.filter((message) => message.type === 'chat');
  const chatIds = chats.map((chat) => chat.id);
  assert(new Set(chatIds).size === chatIds.length, `${client.baseUrl} received duplicate chat events`);
}

async function main() {
  const instances = [];
  const clients = [];
  let bases;
  try {
    if (EXISTING_A && EXISTING_B) {
      bases = [EXISTING_A.replace(/\/+$/, ''), EXISTING_B.replace(/\/+$/, '')];
    } else {
      if (!existsSync(resolve(ROOT, 'server/dist/index.js'))) {
        throw new Error('server/dist/index.js is missing; run npm run build first');
      }
      const portA = Number(process.env.FANOUT_PORT_A ?? 3101);
      const portB = Number(process.env.FANOUT_PORT_B ?? 3102);
      const a = startInstance('instance A', portA);
      const b = startInstance('instance B', portB);
      instances.push(a, b);
      await Promise.all([waitForHealth(a), waitForHealth(b)]);
      await waitForSingleSimulator(instances);
      bases = [a.base, b.base];
      console.log('Healthy: two Redis-backed instances; exactly one simulator is active.');
    }

    for (const base of bases) {
      const health = await request(base, '/api/health');
      assert(health.body.status === 'ok', `${base} health check failed`);
    }

    const suffix = randomUUID();
    const signup = await request(bases[0], '/api/auth/signup', {
      expected: 201,
      method: 'POST',
      body: {
        email: `fanout-${suffix}@example.test`,
        password: `Fanout-${suffix}-Pass`,
        name: `Fanout ${suffix.slice(0, 8)}`,
      },
    });
    const token = signup.body.token;

    const matchPath = `/api/matches/${encodeURIComponent(MATCH_ID)}`;
    const snapshot = await request(bases[0], matchPath);
    const baseline = snapshot.body.lastSeq;
    assert(Number.isInteger(baseline), 'Match snapshot returned an invalid lastSeq');

    const [clientA, clientB] = await Promise.all([
      connectClient(bases[0], baseline),
      connectClient(bases[1], baseline),
    ]);
    clients.push(clientA, clientB);

    const liveBaseline = (await request(bases[0], matchPath)).body.lastSeq;
    const ballA = await clientA.waitFor((message) => message.type === 'ball' && message.seq > liveBaseline);
    const ballB = await clientB.waitFor((message) => message.type === 'ball' && message.seq === ballA.seq);
    assert(ballB.seq === ballA.seq, 'Instances received different live ball seqs');
    assert(JSON.stringify(ballA) === JSON.stringify(ballB), 'Live ball payload differs across instances');

    const expectedSeqs = [liveBaseline + 1, liveBaseline + 2, liveBaseline + 3];
    await Promise.all(expectedSeqs.flatMap((seq) => [
      clientA.waitFor((message) => message.type === 'ball' && message.seq === seq),
      clientB.waitFor((message) => message.type === 'ball' && message.seq === seq),
    ]));
    for (const client of clients) {
      const received = client.messages
        .filter((message) => message.type === 'ball'
          && message.seq > liveBaseline
          && message.seq <= liveBaseline + 3)
        .map((message) => message.seq);
      assert(
        JSON.stringify(received) === JSON.stringify(expectedSeqs),
        `${client.baseUrl} did not receive each new ball exactly once: ${received.join(',')}`,
      );
    }
    console.log(`Ball fan-out: seqs ${expectedSeqs.join(', ')} reached clients on both instances once each.`);

    const chatText = `Fanout check ${suffix}`;
    const chat = await request(bases[0], `${matchPath}/chat`, {
      expected: 201,
      method: 'POST',
      token,
      body: { text: chatText },
    });
    const chatId = chat.body.chat.id;
    for (const client of clients) {
      const message = await client.waitFor((item) => item.type === 'chat' && item.id === chatId);
      assert(message.text === chatText, `${client.baseUrl} received the wrong chat text`);
      const copies = client.messages.filter((item) => item.type === 'chat' && item.id === chatId);
      assert(copies.length === 1, `${client.baseUrl} received the chat event ${copies.length} times`);
    }
    console.log('Chat fan-out: the message reached clients on both instances once each.');

    const limitedSignup = await request(bases[1], '/api/auth/signup', {
      expected: 201,
      method: 'POST',
      body: {
        email: `fanout-limit-${suffix}@example.test`,
        password: `Fanout-${suffix}-Pass`,
        name: `Limit ${suffix.slice(0, 8)}`,
      },
    });
    const limitToken = limitedSignup.body.token;
    const limitResults = await Promise.all(Array.from({ length: 5 }, (_, index) => request(
      bases[index % 2],
      `${matchPath}/chat`,
      {
        method: 'POST',
        token: limitToken,
        body: { text: `Limit check ${index + 1}` },
      },
    )));
    assert(
      limitResults.every((result) => result.status === 201),
      `Shared chat limit rejected an allowed message: ${limitResults.map((r) => r.status).join(',')}`,
    );
    const sixth = await request(bases[1], `${matchPath}/chat`, {
      expected: 429,
      method: 'POST',
      token: limitToken,
      body: { text: 'Limit check 6' },
    });
    assert(sixth.body.error?.code === 'RATE_LIMITED', 'Sixth chat message did not return RATE_LIMITED');
    assert(Number(sixth.headers.get('retry-after')) > 0, 'Rate-limited response is missing Retry-After');
    console.log('Shared chat limit: 6th message across the two instances returned 429.');

    for (const client of clients) assertClientState(client, baseline);
    console.log('No duplicate seqs or chat events; ball seqs contiguous on both clients.');
    console.log('Fan-out check PASS');
  } catch (error) {
    for (const instance of instances) {
      console.error(`--- ${instance.name} logs ---\n${instance.logs}`);
    }
    throw error;
  } finally {
    for (const client of clients) client.close();
    await Promise.all(instances.map(stopInstance));
  }
}

main().catch((error) => {
  console.error('Fan-out check failed:', error);
  process.exitCode = 1;
});
