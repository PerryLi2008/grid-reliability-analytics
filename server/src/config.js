import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });

const isTest = process.env.NODE_ENV === 'test';

/** Tests run against a separate database: the main one with a `_test` suffix. */
function testUrlFrom(url) {
  const u = new URL(url);
  u.pathname += '_test';
  return u.toString();
}

function resolveDatabaseUrl() {
  const main = process.env.DATABASE_URL;
  if (!isTest) return main;
  return process.env.TEST_DATABASE_URL ?? (main && testUrlFrom(main));
}

export const config = {
  rootDir,
  isTest,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: resolveDatabaseUrl(),
  /**
   * Read-only demo mode, for a copy that is reachable from the internet:
   * every request that would change data is refused.
   */
  readOnly: process.env.READ_ONLY_DEMO === 'true',
  /** Planning assumption used to convert a feeder's MVA rating to MW. */
  powerFactor: 0.95,
  /** Loading (share of rating) at which planners start a capacity project. */
  planningThreshold: 0.9,
};

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
}
