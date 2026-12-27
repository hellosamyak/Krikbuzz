import { config } from './config.js';
import { initDb, pool } from './db.js';
import { createApp } from './app.js';
import { AdvisoryLock, advisoryKey } from './lock.js';
import { Simulator } from './simulator.js';
import { closeBus, connectBus, publishBall } from './bus.js';
import { attachWs } from './ws.js';
import { closeChatRateLimiter } from './chatRateLimit.js';
import { startBallPruning } from './pruning.js';

const MATCH_ID = 'demo';

async function main(): Promise<void> {
  await initDb();
  await connectBus();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`krikbuzz server listening on port ${config.port}`);
  });
  const wsHub = attachWs(server);
  const stopBallPruning = startBallPruning(config.ballRetentionDays);

  const lock = new AdvisoryLock(advisoryKey(MATCH_ID));
  let sim: Simulator | null = null;
  if (await lock.acquire()) {
    sim = new Simulator(MATCH_ID, config.simIntervalMs, (ball) => publishBall(MATCH_ID, ball));
    sim.start();
    console.log('advisory lock acquired; simulator active');
  } else {
    console.log('advisory lock held by another instance; simulator inactive');
  }

  let shutdownPromise: Promise<void> | undefined;
  const shutdown = (signal: string) => {
    if (shutdownPromise) return;
    console.log(`received ${signal}; shutting down`);
    shutdownPromise = (async () => {
      let failed = false;
      const cleanup = async (name: string, action: () => Promise<unknown>) => {
        try {
          await action();
        } catch (err) {
          failed = true;
          console.error(`${name} shutdown failed`, err);
        }
      };

      await cleanup('simulator', () => sim?.stop() ?? Promise.resolve());
      await cleanup('ball pruning', () => stopBallPruning());
      await cleanup('WebSocket hub', () => wsHub.close());
      await cleanup('HTTP server', () => new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }));
      await cleanup('advisory lock', () => lock.release());
      await cleanup('chat rate limiter', () => closeChatRateLimiter());
      await cleanup('event bus', () => closeBus());
      await cleanup('database pool', () => pool.end());
      if (failed) process.exitCode = 1;
    })();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
