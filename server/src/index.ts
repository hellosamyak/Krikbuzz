import { config } from './config.js';
import { initDb, pool } from './db.js';
import { createApp } from './app.js';
import { AdvisoryLock, advisoryKey } from './lock.js';
import { Simulator } from './simulator.js';
import { publishBall } from './bus.js';
import { attachWs } from './ws.js';
import { closeChatRateLimiter } from './chatRateLimit.js';

const MATCH_ID = 'demo';

async function main(): Promise<void> {
  await initDb();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`krikbuzz server listening on port ${config.port}`);
  });
  const wsHub = attachWs(server);

  const lock = new AdvisoryLock(advisoryKey(MATCH_ID));
  let sim: Simulator | null = null;
  if (await lock.acquire()) {
    sim = new Simulator(MATCH_ID, config.simIntervalMs, (ball) => publishBall(MATCH_ID, ball));
    sim.start();
  } else {
    console.log('advisory lock held by another instance; simulator inactive');
  }

  const shutdown = () => {
    void (sim?.stop() ?? Promise.resolve()).then(() => {
      void wsHub.close().finally(() => server.close(() => {
        void lock.release()
          .catch((err) => console.error('lock release failed', err))
          .finally(() => closeChatRateLimiter()
            .catch((err) => console.error('chat rate limiter close failed', err))
            .finally(() => pool.end().finally(() => process.exit(0))));
      }));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
