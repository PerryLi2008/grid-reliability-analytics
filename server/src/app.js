import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { ApiError, errorHandler, readOnlyGuard } from './lib/errors.js';
import { api } from './routes/api.js';

/** One line per request: method, path, status and how long it took. */
function requestLog(req, res, next) {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`);
  });
  next();
}

/**
 * @param {object} [options]
 * @param {boolean} [options.readOnly]  refuse every change; defaults to READ_ONLY_DEMO
 */
export function createApp({ readOnly = config.readOnly } = {}) {
  const app = express();
  app.locals.readOnly = readOnly;
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '2mb' }));
  if (!config.isTest) app.use('/api', requestLog);

  app.use('/api', readOnlyGuard);
  app.use('/api', api);
  app.use('/api', (req, res, next) => next(new ApiError(404, 'not_found', 'No such endpoint')));

  // In production the same process serves the built React app. Any path that
  // is not a file falls through to index.html so client-side routes work.
  const clientDist = path.join(config.rootDir, 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      return res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
