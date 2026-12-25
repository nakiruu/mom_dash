import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type {
  CreateCalendarEventInput,
  UpdateCalendarEventInput,
} from '../../shared/types.js';
import {
  CalendarInputError,
  createCalendarEvent,
  deleteCalendarEvent,
  getCalendarData,
  updateCalendarEvent,
} from '../services/googleCalendar.js';
import { MealieValidationError } from '../services/mealie.js';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readCreateInput(body: Record<string, unknown>): CreateCalendarEventInput {
  const input: CreateCalendarEventInput = {
    title: typeof body.title === 'string' ? body.title : '',
    date: typeof body.date === 'string' ? body.date : '',
    allDay: typeof body.allDay === 'boolean' ? body.allDay : false,
  };
  if (typeof body.endDate === 'string') input.endDate = body.endDate;
  if (typeof body.startTime === 'string') input.startTime = body.startTime;
  if (typeof body.endTime === 'string') input.endTime = body.endTime;
  if (typeof body.accountId === 'string') input.accountId = body.accountId;
  if (typeof body.location === 'string') input.location = body.location;
  if (typeof body.description === 'string') input.description = body.description;
  return input;
}

function readUpdateInput(body: Record<string, unknown>): UpdateCalendarEventInput {
  const input: UpdateCalendarEventInput = {};
  if (typeof body.title === 'string') input.title = body.title;
  if (typeof body.date === 'string') input.date = body.date;
  if (typeof body.endDate === 'string') input.endDate = body.endDate;
  if (typeof body.allDay === 'boolean') input.allDay = body.allDay;
  if (typeof body.startTime === 'string') input.startTime = body.startTime;
  if (typeof body.endTime === 'string') input.endTime = body.endTime;
  if (typeof body.accountId === 'string') input.accountId = body.accountId;
  if (typeof body.location === 'string') input.location = body.location;
  if (typeof body.description === 'string') input.description = body.description;
  return input;
}

export function createCalendarRouter(getConfig: () => AppConfig): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const data = await getCalendarData(getConfig(), req.query.refresh === '1');
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  router.post('/events', async (req, res, next) => {
    const body = asRecord(req.body);
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const event = await createCalendarEvent(getConfig(), readCreateInput(body));
      res.status(201).json(event);
    } catch (error) {
      if (error instanceof CalendarInputError || error instanceof MealieValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.patch('/events/:eventId', async (req, res, next) => {
    const eventId = String(req.params.eventId ?? '');
    const body = asRecord(req.body);
    if (!eventId) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    if (!body) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const event = await updateCalendarEvent(getConfig(), eventId, readUpdateInput(body));
      if (!event) {
        res.status(404).json({ error: 'Event not found' });
        return;
      }
      res.json(event);
    } catch (error) {
      if (error instanceof CalendarInputError || error instanceof MealieValidationError) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.delete('/events/:eventId', async (req, res, next) => {
    const eventId = String(req.params.eventId ?? '');
    if (!eventId) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    try {
      const deleted = await deleteCalendarEvent(getConfig(), eventId);
      if (!deleted) {
        res.status(404).json({ error: 'Event not found' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
