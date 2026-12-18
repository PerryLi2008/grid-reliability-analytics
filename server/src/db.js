import pg from 'pg';
import { config } from './config.js';

// node-postgres returns NUMERIC and BIGINT as strings and DATE as a JS Date at
// local midnight. The numbers here fit a double, and a calendar date is safer
// as 'YYYY-MM-DD' text than as a timestamp that can shift across time zones.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export function query(text, params) {
  return pool.query(text, params);
}

/** Run `fn(client)` inside one transaction; roll back if it throws. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
