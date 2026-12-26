import { config } from './config.js';
import { initDb, pool } from './db.js';
import { createApp } from './app.js';

async function main(): Promise<void> {
  await initDb();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`krikbuzz server listening on port ${config.port}`);
  });

  const shutdown = () => {
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
