import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const migrationsDir = path.join(config.rootDir, 'db', 'migrations');

/**
 * Apply every SQL file in db/migrations that has not run yet, in file-name
 * order, each in its own transaction. Returns the names it applied.
 */
export async function migrate(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migration (
      filename   text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const done = new Set(
    (await pool.query('SELECT filename FROM public.schema_migration')).rows.map((r) => r.filename),
  );
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

  const applied = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO public.schema_migration (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${err.message}`, { cause: err });
    } finally {
      client.release();
    }
  }
  return applied;
}
