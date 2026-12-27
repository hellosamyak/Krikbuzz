import type { BallData } from '@krikbuzz/shared';

export type BusEvent =
  | { type: 'ball'; matchId: string; ball: BallData; at: number }
  | { type: 'commentary'; matchId: string; ballSeq: number; text: string }
  | { type: 'chat'; matchId: string; id: string; name: string; text: string; at: string }
  | { type: 'leaderboard'; matchId: string; top: unknown[] };

export type BusHandler = (event: BusEvent) => void;

export interface Bus {
  publish(event: BusEvent): void;
  subscribe(matchId: string, handler: BusHandler): () => void;
}

export function subscriberCount(matchId: string): number {
  return busMatchSubscriberCounts.get(matchId) ?? 0;
}

const busMatchSubscriberCounts = new Map<string, number>();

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
    busMatchSubscriberCounts.set(matchId, (busMatchSubscriberCounts.get(matchId) ?? 0) + 1);
    return () => {
      handlers.delete(handler);
      busMatchSubscriberCounts.set(matchId, Math.max(0, (busMatchSubscriberCounts.get(matchId) ?? 1) - 1));
      if (handlers.size === 0) this.rooms.delete(matchId);
    };
  }
}

export const bus: Bus = new InMemoryBus();

export function publishBall(matchId: string, ball: BallData): void {
  bus.publish({ type: 'ball', matchId, ball, at: Date.now() });
}

export function eventToMessage(event: BusEvent): Record<string, unknown> {
  switch (event.type) {
    case 'ball':
      return { ...event.ball, at: event.at };
    case 'commentary':
      return { type: 'commentary', ballSeq: event.ballSeq, text: event.text };
    case 'chat':
      return { type: 'chat', id: event.id, name: event.name, text: event.text, at: event.at };
    case 'leaderboard':
      return { type: 'leaderboard', top: event.top };
  }
}
