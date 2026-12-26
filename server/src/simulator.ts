import type { BallData } from '@krikbuzz/shared';
import { writeBall, type PublishBall } from './writer.js';

export class Simulator {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(
    private readonly matchId: string,
    private readonly intervalMs: number,
    private readonly publish?: PublishBall,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<BallData | null> {
    try {
      const result = await writeBall(this.matchId, this.publish);
      return result?.ball ?? null;
    } catch (err) {
      console.error('simulator tick failed', err);
      return null;
    }
  }

  private schedule(ms: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick().finally(() => this.schedule(this.intervalMs));
    }, ms);
  }
}
