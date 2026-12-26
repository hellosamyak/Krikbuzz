import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { config } from './config.js';

export const pool = new Pool({ connectionString: config.databaseUrl });

export async function initDb(): Promise<void> {
  const schemaPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql');
  const schema = await readFile(schemaPath, 'utf8');
  await pool.query(schema);

  const passwordHash = await bcrypt.hash(config.adminPassword, 10);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, 'Admin', 'admin')
     ON CONFLICT (email) DO UPDATE
     SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, role = 'admin'`,
    [config.adminEmail, passwordHash],
  );
}
