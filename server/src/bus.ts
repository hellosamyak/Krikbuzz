import type { BallData } from '@krikbuzz/shared';
import { createClient } from 'redis';
import { config } from './config.js';

export type BusEvent =
  | { type: 'ball'; matchId: string; ball: BallData; at: number }
  | { type: 'commentary'; matchId: string; ballSeq: number; text: string }
  | { type: 'innings_summary'; matchId: string; innings: number; highlights: string[]; source: 'template' | 'ai' }
  | { type: 'chat'; matchId: string; id: string; name: string; text: string; at: string }
  | { type: 'leaderboard'; matchId: string; top: unknown[] };

export type BusHandler = (event: BusEvent) => void;

export interface Bus {
  publish(event: BusEvent): void;
  subscribe(matchId: string, handler: BusHandler): () => void;
  connect?(): Promise<void>;
  close?(): Promise<void>;
}

export function subscriberCount(matchId: string): number {
  return busMatchSubscriberCounts.get(matchId) ?? 0;
}

const busMatchSubscriberCounts = new Map<string, number>();

function addSubscriber(matchId: string): void {
  busMatchSubscriberCounts.set(matchId, (busMatchSubscriberCounts.get(matchId) ?? 0) + 1);
}

function removeSubscriber(matchId: string): void {
  busMatchSubscriberCounts.set(matchId, Math.max(0, (busMatchSubscriberCounts.get(matchId) ?? 1) - 1));
}

class InMemoryBus implements Bus {
  private rooms = new Map<string, Set<BusHandler>>();

  publish(event: BusEvent): void {
    const handlers = this.rooms.get(event.matchId);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      handler(event);
    }
  }

  subscribe(matchId: string, handler: BusHandler): () => void {
    let handlers = this.rooms.get(matchId);
    if (!handlers) {
      handlers = new Set();
      this.rooms.set(matchId, handlers);
    }
    handlers.add(handler);
    addSubscriber(matchId);
    return () => {
      handlers.delete(handler);
      removeSubscriber(matchId);
      if (handlers.size === 0) this.rooms.delete(matchId);
    };
  }
}

const CHANNEL_PREFIX = 'krikbuzz:bus:';
const CHANNEL_PATTERN = `${CHANNEL_PREFIX}*`;

function channelFor(matchId: string): string {
  return `${CHANNEL_PREFIX}${matchId}`;
}

class RedisBus implements Bus {
  private readonly publisher;
  private readonly subscriber;
  private readonly rooms = new Map<string, Set<BusHandler>>();
  private connecting: Promise<void> | undefined;
  private subscribed = false;

  constructor(private readonly url: string) {
    this.publisher = createClient({ url });
    this.subscriber = createClient({ url });
    this.publisher.on('error', (err) => console.error('bus publisher Redis error', err));
    this.subscriber.on('error', (err) => console.error('bus subscriber Redis error', err));
  }

  connect(): Promise<void> {
    if (!this.connecting) {
      this.connecting = this.doConnect().catch((err) => {
        this.connecting = undefined;
        throw err;
      });
    }
    return this.connecting;
  }

  private async doConnect(): Promise<void> {
    if (!this.publisher.isOpen) await this.publisher.connect();
    if (!this.subscriber.isOpen) await this.subscriber.connect();
    if (!this.subscribed) {
      await this.subscriber.pSubscribe(CHANNEL_PATTERN, (message) => {
        this.handleMessage(message);
      });
      this.subscribed = true;
    }
  }

  private handleMessage(message: string): void {
    let event: BusEvent;
    try {
      event = JSON.parse(message) as BusEvent;
    } catch (err) {
      console.error('bus received invalid JSON', err);
      return;
    }
    if (!event || typeof event !== 'object' || typeof event.matchId !== 'string') return;
    const handlers = this.rooms.get(event.matchId);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      handler(event);
    }
  }

  publish(event: BusEvent): void {
    const payload = JSON.stringify(event);
    const channel = channelFor(event.matchId);
    void this.connect()
      .then(() => this.publisher.publish(channel, payload))
      .catch((err) => console.error('bus publish failed', err));
  }

  subscribe(matchId: string, handler: BusHandler): () => void {
    let handlers = this.rooms.get(matchId);
    if (!handlers) {
      handlers = new Set();
      this.rooms.set(matchId, handlers);
    }
    handlers.add(handler);
    addSubscriber(matchId);
    void this.connect().catch((err) => console.error('bus subscribe connect failed', err));
    return () => {
      const current = this.rooms.get(matchId);
      if (current) {
        current.delete(handler);
        if (current.size === 0) this.rooms.delete(matchId);
      }
      removeSubscriber(matchId);
    };
  }

  async close(): Promise<void> {
    this.rooms.clear();
    const clients = [this.subscriber, this.publisher];
    for (const client of clients) {
      try {
        if (client.isOpen) await client.quit();
      } catch {
        client.destroy();
      }
    }
  }
}

export function createBus(redisUrl?: string): Bus {
  return redisUrl ? new RedisBus(redisUrl) : new InMemoryBus();
}

export const bus: Bus = createBus(config.redisUrl);

export async function connectBus(): Promise<void> {
  await bus.connect?.();
}

export async function closeBus(): Promise<void> {
  await bus.close?.();
}

export function publishBall(matchId: string, ball: BallData): void {
  bus.publish({ type: 'ball', matchId, ball, at: Date.now() });
}

export function eventToMessage(event: BusEvent): Record<string, unknown> {
  switch (event.type) {
    case 'ball':
      return { ...event.ball, at: event.at };
    case 'commentary':
      return { type: 'commentary', ballSeq: event.ballSeq, text: event.text };
    case 'innings_summary':
      return { type: 'innings_summary', innings: event.innings, highlights: event.highlights, source: event.source };
    case 'chat':
      return { type: 'chat', id: event.id, name: event.name, text: event.text, at: event.at };
    case 'leaderboard':
      return { type: 'leaderboard', top: event.top };
  }
}
