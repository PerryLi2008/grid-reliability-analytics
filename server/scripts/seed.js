// Reset the database to the synthetic demo data set.
// This deletes every row in the grid schema first.
import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { generate } from '../src/seed/generate.js';
import { loadDataset } from '../src/seed/load.js';

await migrate(pool);
const counts = await loadDataset(generate(42));
console.log('Seeded:', counts);
await pool.end();
