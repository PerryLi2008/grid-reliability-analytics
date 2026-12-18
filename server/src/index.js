import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

// Fail at start-up, with a clear message, if the database is unreachable.
await pool.query('SELECT 1');

const server = createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}${config.readOnly ? ' (read-only demo)' : ''}`);
});

// Finish in-flight requests and close database connections on shutdown.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
