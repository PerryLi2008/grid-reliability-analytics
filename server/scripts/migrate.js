import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';

const applied = await migrate(pool);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
await pool.end();
