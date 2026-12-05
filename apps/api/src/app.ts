import express, { type Express } from 'express';

/**
 * Builds the HTTP app. Kept separate from server.ts so tests can mount it on an ephemeral port.
 * Phase 1 exposes only a health check; the token report route arrives in a later phase.
 */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  return app;
}
