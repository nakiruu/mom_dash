import { Router, type Request, type Response } from 'express';
import type { AppConfig } from '../config.js';
import type {
  ImportMealieRecipeInput,
  ScheduleMealieRecipeInput,
} from '../../shared/types.js';
import { clearCalendarCache } from '../services/googleCalendar.js';
import {
  MealieValidationError,
  deleteMealieMealPlan,
  fetchMealieImage,
  getMealieDashboard,
  getMealieRecipeDetail,
  importRecipeFromUrl,
  moveMealieMealPlan,
  scheduleMealieMealPlan,
} from '../services/mealie.js';
import { backfillRecipeSources, getRecipeFeed } from '../services/recipeFeeds.js';
import { RecipePreviewValidationError, previewRecipeFromUrl } from '../services/recipeScraper.js';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseRecipeInput(body: Record<string, unknown>): ImportMealieRecipeInput {
  const input: ImportMealieRecipeInput = {
    url: typeof body.url === 'string' ? body.url : '',
  };
  if (typeof body.title === 'string') input.title = body.title;
  if (typeof body.summary === 'string') input.summary = body.summary;
  if (typeof body.imageUrl === 'string' || body.imageUrl === null) {
    input.imageUrl = body.imageUrl;
  }
  if (Array.isArray(body.categories)) {
    input.categories = body.categories.filter(
      (value): value is string => typeof value === 'string',
    );
  }
  if (typeof body.sourceName === 'string') input.sourceName = body.sourceName;
  return input;
}

export function createMealieRouter(getConfig: () => AppConfig): Router {
  const router = Router();

  const handleDashboard = async (req: Request, res: Response) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const data = await getMealieDashboard(getConfig(), search);
      res.json(data);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load Mealie dashboard',
      });
    }
  };

  router.get('/', handleDashboard);
  router.get('/dashboard', handleDashboard);

  const handleDiscover = async (req: Request, res: Response) => {
    try {
      const q =
        typeof req.query.q === 'string'
          ? req.query.q
          : typeof req.query.search === 'string'
            ? req.query.search
            : undefined;
      const sourceId =
        typeof req.query.sourceId === 'string' && req.query.sourceId.trim()
          ? req.query.sourceId.trim()
          : undefined;
      let limit: number | undefined;
      if (typeof req.query.limit === 'string' && req.query.limit.trim()) {
        const parsed = Number(req.query.limit);
        if (Number.isFinite(parsed)) limit = parsed;
      }
      const data = await getRecipeFeed(req.query.refresh === '1', {
        sourceId,
        query: q,
        limit,
      });
      res.json(data);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load recipe feed',
      });
    }
  };

  router.get('/discover', handleDiscover);
  router.get('/feeds', handleDiscover);

  router.post('/discover/backfill', async (_req, res) => {
    try {
      const data = await backfillRecipeSources();
      res.status(200).json(data);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to backfill recipe sources',
      });
    }
  });

  router.post('/discover/preview', async (req, res) => {
    const body = asRecord(req.body);
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const recipe = await previewRecipeFromUrl(parseRecipeInput(body));
      res.status(200).json(recipe);
    } catch (error) {
      if (error instanceof RecipePreviewValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to preview recipe',
      });
    }
  });

  router.post('/recipes/import', async (req, res) => {
    const body = asRecord(req.body);
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const result = await importRecipeFromUrl(getConfig(), parseRecipeInput(body));
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof MealieValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to import recipe',
      });
    }
  });

  router.get('/recipes/:slugOrId', async (req, res) => {
    const slugOrId = String(req.params.slugOrId ?? '');
    if (!slugOrId) {
      res.status(404).json({ error: 'Recipe not found' });
      return;
    }
    try {
      const recipe = await getMealieRecipeDetail(getConfig(), slugOrId);
      if (!recipe) {
        res.status(404).json({ error: 'Recipe not found' });
        return;
      }
      res.json(recipe);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load recipe',
      });
    }
  });

  router.get('/image/:recipeId', async (req, res) => {
    const recipeId = String(req.params.recipeId ?? '');
    if (!recipeId) {
      res.status(404).json({ error: 'Image not found' });
      return;
    }
    try {
      const image = await fetchMealieImage(getConfig(), recipeId);
      if (!image) {
        res.status(404).json({ error: 'Image not found' });
        return;
      }
      res.setHeader('Content-Type', image.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      res.send(Buffer.from(image.buffer));
    } catch {
      res.status(404).json({ error: 'Image not found' });
    }
  });

  router.post('/mealplan', async (req, res) => {
    const body = asRecord(req.body);
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const input: ScheduleMealieRecipeInput = {
      date: typeof body.date === 'string' ? body.date : '',
      entryType: (typeof body.entryType === 'string'
        ? body.entryType
        : '') as ScheduleMealieRecipeInput['entryType'],
      recipeName: typeof body.recipeName === 'string' ? body.recipeName : '',
    };
    if (typeof body.recipeId === 'string') input.recipeId = body.recipeId;
    if (typeof body.recipeSlug === 'string') input.recipeSlug = body.recipeSlug;
    if (typeof body.imageUrl === 'string' || body.imageUrl === null) {
      input.imageUrl = body.imageUrl;
    }
    try {
      const item = await scheduleMealieMealPlan(getConfig(), input);
      clearCalendarCache();
      res.status(201).json(item);
    } catch (error) {
      if (error instanceof MealieValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to schedule meal plan item',
      });
    }
  });

  router.patch('/mealplan/:planId', async (req, res) => {
    const planId = String(req.params.planId ?? '');
    if (!planId) {
      res.status(404).json({ error: 'Meal plan item not found' });
      return;
    }
    const body = asRecord(req.body);
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const item = await moveMealieMealPlan(
        getConfig(),
        planId,
        typeof body.date === 'string' ? body.date : '',
      );
      if (!item) {
        res.status(404).json({ error: 'Meal plan item not found' });
        return;
      }
      clearCalendarCache();
      res.json(item);
    } catch (error) {
      if (error instanceof MealieValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to move meal plan item',
      });
    }
  });

  router.delete('/mealplan/:planId', async (req, res) => {
    const planId = String(req.params.planId ?? '');
    if (!planId) {
      res.status(404).json({ error: 'Meal plan item not found' });
      return;
    }
    try {
      const deleted = await deleteMealieMealPlan(getConfig(), planId);
      if (!deleted) {
        res.status(404).json({ error: 'Meal plan item not found' });
        return;
      }
      clearCalendarCache();
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to delete meal plan item',
      });
    }
  });

  return router;
}
