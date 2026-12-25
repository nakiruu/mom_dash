import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { getDolphinsStatus } from '../services/sports.js';

export function createSportsRouter(getConfig: () => AppConfig): Router {
  const router = Router();

  router.get('/dolphins', async (req, res, next) => {
    try {
      const data = await getDolphinsStatus(getConfig(), req.query.refresh === '1');
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
