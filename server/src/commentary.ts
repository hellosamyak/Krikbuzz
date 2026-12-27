import { createHash } from 'node:crypto';
import type { BallData } from '@krikbuzz/shared';
import { z } from 'zod';
import { bus, subscriberCount } from './bus.js';
import { pool } from './db.js';
import { llm, type LlmClient } from './llm.js';

const resultSchema = z.array(z.object({
  id: z.union([z.number(), z.string()]),
  line: z.string().min(1).max(160),
}).strict());

const connectedMatches = new Map<string, number>();

export function setMatchConnected(matchId: string, connected: boolean): void {
  const count = connectedMatches.get(matchId) ?? 0;
  const next = connected ? count + 1 : Math.max(0, count - 1);
  if (next === 0) connectedMatches.delete(matchId);
  else connectedMatches.set(matchId, next);
}

export function cacheKeyFor(ball: BallData): string {
  const facts = {
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runs: ball.runs,
    extraType: ball.extraType,
    wicket: ball.wicket,
    legal: ball.legal,
  };
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}

function numberWordsForBall(ball: BallData): Set<string> {
  const allowed = new Set<string>();
  const words = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
  const values = [
    ball.innings, ball.over, ball.ball, ball.runs.bat, ball.runs.extras,
    ball.score.runs, ball.score.wickets,
  ];
  for (const value of values) {
    const text = String(value);
    allowed.add(text);
    if (value >= 0 && value < words.length) allowed.add(words[value]);
  }
  return allowed;
}

export function validCommentaryLine(ball: BallData, line: string): boolean {
  if (line.split(/\s+/).filter(Boolean).length > 20) return false;
  const allowed = numberWordsForBall(ball);
  const digitTokens = line.match(/\d+(?:\.\d+)?/g) ?? [];
  if (digitTokens.some((token) => !allowed.has(token))) return false;
  const words = line.toLowerCase().match(/[a-z]+/g) ?? [];
  return !words.some((word) => (
    /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)$/.test(word)
    && !allowed.has(word)
  ));
}

interface QueuedBall {
  matchId: string;
  ball: BallData;
  key: string;
}

export class CommentaryQueue {
  private queue = new Map<string, QueuedBall>();
  private lastCall = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private client: LlmClient = llm) {
    this.schedule();
  }

  setClient(client: LlmClient): void {
    this.client = client;
  }

  enqueue(matchId: string, ball: BallData): void {
    const key = cacheKeyFor(ball);
    this.queue.set(`${matchId}:${ball.seq}`, { matchId, ball, key });
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().finally(() => this.schedule());
    }, 1000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async flush(force = false): Promise<void> {
    if (this.queue.size === 0) return;
    const now = Date.now();
    if (!force && now - this.lastCall < 20_000) return;

    const candidates = [...this.queue.values()].slice(0, 6);
    if (candidates.every((item) => (
      (connectedMatches.get(item.matchId) ?? 0) === 0
      && subscriberCount(item.matchId) === 0
    ))) return;

    const uncached: QueuedBall[] = [];
    for (const item of candidates) {
      const cached = await pool.query<{ line: string }>(
        'SELECT line FROM commentary_cache WHERE cache_key = $1',
        [item.key],
      );
      if (cached.rows.length > 0) {
        await this.apply(item, cached.rows[0].line);
        this.queue.delete(`${item.matchId}:${item.ball.seq}`);
      } else {
        uncached.push(item);
      }
    }
    if (uncached.length === 0) return;

    this.lastCall = now;
    try {
      const payload = await this.client(
        [
          {
            role: 'system',
            content: 'Write short cricket commentary for each ball. Return JSON only as [{"id":seq,"line":"text"}]. Each line has at most 20 words. Use only numbers present in that ball data.',
          },
          {
            role: 'user',
            content: JSON.stringify(uncached.map(({ ball }) => ({ id: ball.seq, ball }))),
          },
        ],
        { json: true, timeoutMs: 2500, priority: 'commentary' },
      );
      const parsed = resultSchema.safeParse(payload);
      if (!parsed.success) return;
      const byId = new Map(parsed.data.map((item) => [String(item.id), item.line]));
      for (const item of uncached) {
        const line = byId.get(String(item.ball.seq));
        if (!line || !validCommentaryLine(item.ball, line)) continue;
        await pool.query(
          'INSERT INTO commentary_cache (cache_key, line) VALUES ($1, $2) ON CONFLICT (cache_key) DO UPDATE SET line = EXCLUDED.line',
          [item.key, line],
        );
        await this.apply(item, line);
      }
    } catch (err) {
      console.error('commentary LLM failed; keeping templates', err);
    } finally {
      for (const item of uncached) this.queue.delete(`${item.matchId}:${item.ball.seq}`);
    }
  }

  private async apply(item: QueuedBall, line: string): Promise<void> {
    await pool.query(
      `UPDATE balls SET commentary = $1, commentary_source = $2
       WHERE match_id = $3 AND seq = $4`,
    [line, 'ai', item.matchId, item.ball.seq],
    );
    bus.publish({
      type: 'commentary',
      matchId: item.matchId,
      ballSeq: item.ball.seq,
      text: line,
    });
  }
}

export const commentaryQueue = new CommentaryQueue();

export function configureCommentaryClient(client: LlmClient): void {
  commentaryQueue.setClient(client);
}

export function enqueueCommentary(matchId: string, ball: BallData): void {
  commentaryQueue.enqueue(matchId, ball);
}
