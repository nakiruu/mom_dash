import { Router } from 'express';
import { getNewsFeed } from '../services/news.js';

export function createNewsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const data = await getNewsFeed(req.query.refresh === '1');
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
