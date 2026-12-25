import { Router } from 'express';
import type { AppConfig } from '../config.js';
import {
  fetchMrmsTile,
  fetchRadrviewTile,
  getWeatherForecast,
  getWeatherRadar,
} from '../services/weather.js';

function parseTileParam(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function createWeatherRouter(getConfig: () => AppConfig): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const data = await getWeatherForecast(getConfig(), req.query.refresh === '1');
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get('/radar', async (req, res, next) => {
    try {
      const data = await getWeatherRadar(getConfig(), req.query.refresh === '1');
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get('/radar/radrview/:z/:x/:y.png', async (req, res, next) => {
    try {
      const z = parseTileParam(req.params.z);
      const x = parseTileParam(req.params.x);
      const y = parseTileParam(req.params.y);
      if (
        z === null ||
        x === null ||
        y === null ||
        z > 14 ||
        z < 0 ||
        x < 0 ||
        y < 0
      ) {
        res.status(404).json({ error: 'Radar tile not found' });
        return;
      }
      const tile = await fetchRadrviewTile(getConfig(), z, x, y);
      if (!tile) {
        res.status(404).json({ error: 'Radar tile not found' });
        return;
      }
      res.setHeader('Content-Type', tile.contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(Buffer.from(tile.buffer));
    } catch (error) {
      next(error);
    }
  });

  router.get('/radar/mrms/:z/:x/:y.png', async (req, res, next) => {
    try {
      const z = parseTileParam(req.params.z);
      const x = parseTileParam(req.params.x);
      const y = parseTileParam(req.params.y);
      if (z === null || x === null || y === null || z > 12) {
        res.status(404).json({ error: 'Radar tile not found' });
        return;
      }
      const timeParam = typeof req.query.time === 'string' ? req.query.time : undefined;
      const tile = await fetchMrmsTile(z, x, y, timeParam);
      if (!tile) {
        res.status(404).json({ error: 'Radar tile not found' });
        return;
      }
      res.setHeader('Content-Type', tile.contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(Buffer.from(tile.buffer));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
