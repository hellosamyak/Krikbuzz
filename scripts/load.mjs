import { WebSocket } from 'ws';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const MATCH_ID = process.env.MATCH_ID ?? 'demo';
const SOCKETS = Number(process.env.SOCKETS ?? 500);
const DURATION_MS = Number(process.env.DURATION_MS ?? 10000);
const WS_BASE = BASE_URL.replace(/^http/, 'ws');

const health = await fetch(`${BASE_URL}/api/health`);
if (!health.ok) throw new Error(`health check failed: ${health.status}`);

const snapshot = await (await fetch(`${BASE_URL}/api/matches/${MATCH_ID}`)).json();
const since = snapshot.lastSeq;

const latencies = [];
let connected = 0;
let synced = 0;
let ballMessages = 0;

const sockets = await Promise.all(
  Array.from({ length: SOCKETS }, () => new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=${MATCH_ID}&since=${since}`);
    ws.on('open', () => {
      connected += 1;
      resolve(ws);
    });
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'synced') {
        synced += 1;
      } else if (msg.type === 'ball') {
        ballMessages += 1;
        if (typeof msg.at === 'number') latencies.push(Date.now() - msg.at);
      }
    });
  })),
);

await new Promise((resolve) => setTimeout(resolve, DURATION_MS));

for (const ws of sockets) ws.terminate();

latencies.sort((a, b) => a - b);
const percentile = (p) => latencies.length === 0
  ? NaN
  : latencies[Math.min(latencies.length - 1, Math.ceil(p * latencies.length) - 1)];

const p50 = percentile(0.5);
const p95 = percentile(0.95);
console.log(`sockets=${connected}/${SOCKETS} synced=${synced} duration_ms=${DURATION_MS}`);
console.log(`ball_messages=${ballMessages} latency_samples=${latencies.length}`);
console.log(`commit-to-receive p50=${p50}ms p95=${p95}ms max=${latencies.at(-1) ?? NaN}ms`);
const passed = connected === SOCKETS
  && synced === SOCKETS
  && latencies.length > 0
  && p95 < 1000;
console.log(`load check: ${passed ? 'PASS' : 'FAIL'} (requires ${SOCKETS} synced sockets and p95 < 1000ms)`);
if (!passed) process.exitCode = 1;
