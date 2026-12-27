import { pool } from './db.js';

const CURRENT_MATCH_ID = 'demo';
const PRUNING_INTERVAL_MS = 60 * 60 * 1000;

export async function pruneOldBalls(retentionDays: number): Promise<number> {
  const result = await pool.query(
    `DELETE FROM balls AS b
     USING matches AS m
     WHERE b.match_id = m.id
       AND m.id <> $2
       AND m.state->>'status' = 'finished'
       AND b.created_at < now() - ($1::int * INTERVAL '1 day')`,
    [retentionDays, CURRENT_MATCH_ID],
  );
  return result.rowCount ?? 0;
}

export function startBallPruning(retentionDays: number): () => Promise<void> {
  let stopped = false;
  let running: Promise<void> | null = null;

  const run = (): void => {
    if (stopped || running) return;
    running = pruneOldBalls(retentionDays)
      .then(() => undefined)
      .catch((error: unknown) => {
        console.error('ball pruning failed', error);
      })
      .finally(() => {
        running = null;
      });
  };

  run();
  const timer = setInterval(run, PRUNING_INTERVAL_MS);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
