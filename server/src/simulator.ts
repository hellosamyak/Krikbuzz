import type { BallData } from '@krikbuzz/shared';
import { writeBall, type BallSource, type PublishBall } from './writer.js';

export class Simulator {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly matchId: string,
    private readonly intervalMs: number,
    private readonly publish?: PublishBall,
    private readonly source?: BallSource,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.inFlight;
  }

  async tick(): Promise<BallData | null> {
    try {
      const result = await writeBall(this.matchId, this.publish, this.source);
      if (!result && this.source) this.running = false;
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
      const inFlight = this.tick().then(() => {
        if (this.inFlight === inFlight) this.inFlight = null;
        this.schedule(this.intervalMs);
      });
      this.inFlight = inFlight;
    }, ms);
  }
}
