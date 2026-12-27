import type { Server } from 'node:http';
import type { BallData } from '@krikbuzz/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { bus, eventToMessage, type BusEvent } from './bus.js';
import { readBallsSince } from './balls.js';
import { setMatchConnected } from './commentary.js';

const querySchema = z.object({
  matchId: z.string().min(1).max(100),
  since: z.coerce.number().int().min(0).optional(),
});

const MAX_BUFFERED_BYTES = 1_000_000;
const PING_INTERVAL_MS = 30_000;

interface BufferedEvent {
  event: BusEvent;
  raw: string;
}

interface ClientState {
  matchId: string;
  queue: Promise<void>;
  lastSent: number;
  catchingUp: boolean;
  buffered: BufferedEvent[];
  alive: boolean;
}

function sendRaw(ws: WebSocket, raw: string): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(raw);
}

function enqueue(state: ClientState, work: () => void | Promise<void>): void {
  state.queue = state.queue
    .then(work)
    .catch((err) => console.error('ws send failed', err));
}

async function sendBall(
  ws: WebSocket,
  state: ClientState,
  ball: BallData,
  raw?: string,
): Promise<void> {
  if (state.lastSent >= 0 && ball.seq <= state.lastSent) return;
  if (state.lastSent >= 0 && ball.seq > state.lastSent + 1) {
    const missing = await readBallsSince(state.matchId, state.lastSent, ball.seq - 1);
    for (const b of missing) {
      sendRaw(ws, JSON.stringify(b));
      state.lastSent = b.seq;
    }
  }
  sendRaw(ws, raw ?? JSON.stringify(ball));
  state.lastSent = ball.seq;
}

export function attachWs(server: Server) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const states = new Map<WebSocket, ClientState>();
  const roomSubs = new Map<string, () => void>();

  function subscribeRoom(matchId: string): () => void {
    const existing = roomSubs.get(matchId);
    if (existing) return existing;

    const unsubscribe = bus.subscribe(matchId, (event) => {
      const raw = JSON.stringify(eventToMessage(event));
      for (const [ws, state] of states) {
        if (state.matchId !== matchId || ws.readyState !== WebSocket.OPEN) continue;
        if (state.catchingUp) {
          state.buffered.push({ event, raw });
          continue;
        }
        enqueue(state, () => (
          event.type === 'ball'
            ? sendBall(ws, state, event.ball, raw)
            : sendRaw(ws, raw)
        ));
      }
    });
    roomSubs.set(matchId, unsubscribe);
    return unsubscribe;
  }

  function leaveRoom(matchId: string): void {
    for (const state of states.values()) {
      if (state.matchId === matchId) return;
    }
    roomSubs.get(matchId)?.();
    roomSubs.delete(matchId);
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '', 'http://localhost');
    const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) {
      ws.close(1008, 'INVALID_PARAMS');
      return;
    }
    const { matchId, since } = parsed.data;
    const state: ClientState = {
      matchId,
      queue: Promise.resolve(),
      lastSent: since ?? -1,
      catchingUp: true,
      buffered: [],
      alive: true,
    };
    states.set(ws, state);
    subscribeRoom(matchId);
    setMatchConnected(matchId, true);

    ws.on('pong', () => {
      state.alive = true;
    });
    ws.on('error', (err) => {
      console.error('ws error', err);
    });
    ws.on('close', () => {
      states.delete(ws);
      setMatchConnected(matchId, false);
      leaveRoom(matchId);
    });

    void (async () => {
      try {
        if (since !== undefined) {
          const balls = await readBallsSince(matchId, since);
          for (const ball of balls) {
            enqueue(state, () => {
              sendRaw(ws, JSON.stringify(ball));
              if (ball.seq > state.lastSent) state.lastSent = ball.seq;
            });
          }
        }
        const pending = state.buffered.splice(0);
        state.catchingUp = false;
        for (const { event, raw } of pending) {
          enqueue(state, () => (
            event.type === 'ball'
              ? sendBall(ws, state, event.ball, raw)
              : sendRaw(ws, raw)
          ));
        }
        enqueue(state, () => {
          sendRaw(ws, JSON.stringify({ type: 'synced', lastSeq: Math.max(0, state.lastSent) }));
        });
      } catch (err) {
        console.error('ws catch-up failed', err);
        ws.close(1011, 'CATCHUP_FAILED');
      }
    })();
  });

  const pingTimer = setInterval(() => {
    for (const [ws, state] of states) {
      if (!state.alive || ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      ws.ping();
    }
  }, PING_INTERVAL_MS);

  return {
    async close(): Promise<void> {
      clearInterval(pingTimer);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
