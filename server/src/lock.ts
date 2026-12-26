import { Client } from 'pg';
import { config } from './config.js';

export function advisoryKey(matchId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < matchId.length; i += 1) {
    hash ^= matchId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

export class AdvisoryLock {
  private client: Client | null = null;

  constructor(private readonly key: number) {}

  async acquire(): Promise<boolean> {
    if (this.client) return true;
    const client = new Client({ connectionString: config.databaseUrl });
    await client.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1::int) AS locked',
        [this.key],
      );
      if (!rows[0]?.locked) {
        await client.end();
        return false;
      }
      this.client = client;
      return true;
    } catch (err) {
      await client.end();
      throw err;
    }
  }

  async release(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (!client) return;
    try {
      await client.query('SELECT pg_advisory_unlock($1::int)', [this.key]);
    } finally {
      await client.end();
    }
  }
}
