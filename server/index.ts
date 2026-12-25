import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import type { SystemHealthInfo } from '../shared/types.js';
import { loadConfig, type AppConfig } from './config.js';
import { createCalendarRouter } from './routes/calendar.js';
import { createMealieRouter } from './routes/mealie.js';
import { createWeatherRouter } from './routes/weather.js';
import { createSportsRouter } from './routes/sports.js';
import { createNewsRouter } from './routes/news.js';
import { createAdminRouter } from './routes/admin.js';

const isDev = process.argv[1]?.endsWith('.ts') || process.env.NODE_ENV === 'development';
const isProduction = !isDev;

process.env.NODE_ENV ??= isProduction ? 'production' : 'development';

function getSystemHealth(): SystemHealthInfo {
  const memory = process.memoryUsage();
  const totalBytes = os.totalmem();
  const usedBytes = memory.rss;
  return {
    memoryUsedMb: Math.round((usedBytes / 1024 / 1024) * 10) / 10,
    memoryTotalMb: Math.round((totalBytes / 1024 / 1024) * 10) / 10,
    memoryPercent: Math.round((usedBytes / totalBytes) * 1000) / 10,
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
  };
}

function createLiveConfigReader(): () => AppConfig {
  const envPath = path.resolve(process.cwd(), '.env');
  const baseEnv = { ...process.env };
  let lastMtimeMs = -1;
  let cachedConfig = loadConfig();

  return () => {
    try {
      const stat = fs.statSync(envPath);
      if (stat.mtimeMs !== lastMtimeMs) {
        const parsed = dotenv.parse(fs.readFileSync(envPath));
        cachedConfig = loadConfig({ ...baseEnv, ...parsed });
        lastMtimeMs = stat.mtimeMs;
      }
    } catch {
      // .env does not exist or is unreadable; keep current config.
    }
    return cachedConfig;
  };
}

export function createApp(configOverride?: AppConfig): Express {
  const getConfig = configOverride ? () => configOverride : createLiveConfigReader();
  const initialConfig = getConfig();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(cookieParser(initialConfig.sessionSecret));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'ok', system: getSystemHealth() });
  });

  app.use('/api/calendar', createCalendarRouter(getConfig));
  app.use('/api/mealie', createMealieRouter(getConfig));
  app.use('/api/weather', createWeatherRouter(getConfig));
  app.use('/api/sports', createSportsRouter(getConfig));
  app.use('/api/news', createNewsRouter());

  const adminRouter = createAdminRouter(getConfig);
  app.use('/api/admin', adminRouter);
  app.use('/api', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = path.resolve(currentDir, '../client');

  if (isProduction) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile('index.html', { root: clientDist });
    });
  }

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[momdashboard] request error:', error);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

if (!process.env.VITEST) {
  const config = loadConfig();
  const app = createApp();
  const port = config.port || Number(process.env.PORT) || 3001;

  const server = app.listen(port, () => {
    console.log(
      `[momdashboard] server listening on http://localhost:${port} (${process.env.NODE_ENV})`,
    );
  });

  server.on('error', (error) => {
    console.error('[momdashboard] server error:', error);
    process.exitCode = 1;
  });
}

export default createApp;
