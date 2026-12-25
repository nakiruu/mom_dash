import { createHash, randomUUID } from 'node:crypto';
import type {
  CalendarAccountSummary,
  CalendarEventItem,
  CalendarResponse,
  CalendarSourceType,
  CreateCalendarEventInput,
  MealieMealPlanItem,
  UpdateCalendarEventInput,
} from '../../shared/types.js';
import type { AppConfig, GoogleAccountConfig } from '../config.js';
import {
  deleteMealieMealPlan,
  getMealPlanItemsForCalendar,
  moveMealieMealPlan,
} from './mealie.js';
import { getKioskStore, updateKioskStore } from './kioskStore.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars';
const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const REQUEST_TIMEOUT_MS = 15000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MEALIE_ACCOUNT_ID = 'mealie-meals';
const MEALIE_ACCOUNT_LABEL = 'Mealie Meals';
const MEALIE_COLOR = '#f59e0b';

const DEMO_FAMILY_COLOR = '#04b488';
const DEMO_WORK_COLOR = '#3b82f6';

interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface ParsedIcsDate {
  iso: string;
  allDay: boolean;
}

interface GoogleEventDate {
  date?: string;
  dateTime?: string;
}

interface GoogleCalendarEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: GoogleEventDate;
  end?: GoogleEventDate;
}

interface GoogleEventsResponse {
  items?: GoogleCalendarEvent[];
}

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
}

interface CalendarCacheEntry {
  key: string;
  data: CalendarResponse;
  expiresAt: number;
}

let calendarCache: CalendarCacheEntry | null = null;

export class CalendarInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarInputError';
  }
}

export function clearCalendarCache(): void {
  calendarCache = null;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidDateKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isValidDateParts(year, month, day);
}

function normalizeTime(value: string | undefined, fallback: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (TIME_PATTERN.test(trimmed)) return trimmed;
  }
  return fallback;
}

function daysBetweenDateKeys(startKey: string, endKey: string): number {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startKey);
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endKey);
  if (!startMatch || !endMatch) return 0;
  const startMs = Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]));
  const endMs = Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]));
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 0;
  return Math.max(0, Math.round((endMs - startMs) / DAY_MS));
}

function buildEventTiming(input: {
  date: string;
  endDate?: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
}): { start: string; end: string; allDay: boolean } | null {
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  if (!isValidDateKey(date)) return null;

  let effectiveEndDate = date;
  if (typeof input.endDate === 'string' && input.endDate.trim() !== '') {
    const parsedEndDate = input.endDate.trim();
    if (!isValidDateKey(parsedEndDate)) return null;
    effectiveEndDate = parsedEndDate >= date ? parsedEndDate : date;
  }

  if (input.allDay) {
    return { start: date, end: addDaysToDateKey(effectiveEndDate, 1), allDay: true };
  }

  const startTime = normalizeTime(input.startTime, '09:00');
  const [startHourRaw, startMinuteRaw] = startTime.split(':');
  const startMinutes = Number(startHourRaw) * 60 + Number(startMinuteRaw);
  const explicitEndTime =
    typeof input.endTime === 'string' && TIME_PATTERN.test(input.endTime.trim())
      ? input.endTime.trim()
      : undefined;

  if (effectiveEndDate > date) {
    return {
      start: `${date}T${startTime}:00`,
      end: `${effectiveEndDate}T${explicitEndTime ?? startTime}:00`,
      allDay: false,
    };
  }

  let endMinutes: number;
  if (explicitEndTime) {
    const [endHourRaw, endMinuteRaw] = explicitEndTime.split(':');
    endMinutes = Number(endHourRaw) * 60 + Number(endMinuteRaw);
  } else {
    endMinutes = startMinutes + 60;
  }
  if (endMinutes <= startMinutes) endMinutes = startMinutes + 60;

  const endDayOffset = Math.floor(endMinutes / (24 * 60));
  const clampedEnd = endMinutes % (24 * 60);
  const endDate = addDaysToDateKey(date, endDayOffset);
  const endTime = `${pad2(Math.floor(clampedEnd / 60))}:${pad2(clampedEnd % 60)}`;
  return {
    start: `${date}T${startTime}:00`,
    end: `${endDate}T${endTime}:00`,
    allDay: false,
  };
}

function timingDefaultsFromEvent(event: CalendarEventItem): {
  date: string;
  endDate: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  spanDays: number;
} {
  if (event.allDay) {
    const date = event.start.slice(0, 10);
    const endExclusive = event.end.slice(0, 10);
    const endDate =
      isValidDateKey(endExclusive) && endExclusive > date
        ? addDaysToDateKey(endExclusive, -1)
        : date;
    return {
      date,
      endDate,
      allDay: true,
      spanDays: daysBetweenDateKeys(date, endDate),
    };
  }
  const startDate = new Date(event.start);
  const endDateValue = new Date(event.end);
  if (Number.isNaN(startDate.getTime())) {
    const today = formatDateKey(new Date());
    return { date: today, endDate: today, allDay: false, spanDays: 0 };
  }
  const safeEnd = Number.isNaN(endDateValue.getTime()) ? new Date(startDate.getTime() + HOUR_MS) : endDateValue;
  const date = formatDateKey(startDate);
  const rawEndDateKey = formatDateKey(safeEnd);
  const endDate = rawEndDateKey >= date ? rawEndDateKey : date;
  return {
    date,
    endDate,
    allDay: false,
    startTime: `${pad2(startDate.getHours())}:${pad2(startDate.getMinutes())}`,
    endTime: `${pad2(safeEnd.getHours())}:${pad2(safeEnd.getMinutes())}`,
    spanDays: daysBetweenDateKeys(date, endDate),
  };
}

function resolveUpdateEndDate(
  inputEndDate: string | undefined,
  requestedDate: string,
  defaults: { spanDays: number },
): string {
  if (typeof inputEndDate === 'string' && inputEndDate.trim() !== '') {
    const trimmed = inputEndDate.trim();
    if (!isValidDateKey(trimmed)) {
      throw new CalendarInputError('endDate must be a valid YYYY-MM-DD date');
    }
    return trimmed;
  }
  return addDaysToDateKey(requestedDate, defaults.spanDays);
}

function capitalize(value: string): string {
  if (!value) return value;
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function mealPlanItemToCalendarEvent(item: MealieMealPlanItem): CalendarEventItem {
  const event: CalendarEventItem = {
    id: `mealie-${item.id}`,
    accountId: MEALIE_ACCOUNT_ID,
    accountLabel: MEALIE_ACCOUNT_LABEL,
    color: MEALIE_COLOR,
    title: `${capitalize(item.entryType)}: ${item.recipeName || item.title}`,
    start: item.date,
    end: addDaysToDateKey(item.date, 1),
    allDay: true,
    editable: true,
    kind: 'mealie',
    mealiePlanId: item.id,
    mealType: item.entryType,
  };
  if (item.recipeId) event.mealieRecipeId = item.recipeId;
  if (item.recipeSlug) event.mealieRecipeSlug = item.recipeSlug;
  return event;
}

function resolveLocalAccount(
  config: AppConfig,
  accountId: string | undefined,
): { id: string; label: string; color: string } {
  if (accountId && accountId.trim() !== '') {
    const id = accountId.trim();
    const configured = config.googleAccounts.find((account) => account.id === id);
    if (configured) return { id: configured.id, label: configured.label, color: configured.color };
    if (id === 'demo-family') return { id, label: 'Family Calendar', color: DEMO_FAMILY_COLOR };
    if (id === 'demo-work') return { id, label: 'Work & School', color: DEMO_WORK_COLOR };
    if (id === MEALIE_ACCOUNT_ID) {
      return { id, label: MEALIE_ACCOUNT_LABEL, color: MEALIE_COLOR };
    }
    return { id, label: id, color: DEMO_FAMILY_COLOR };
  }
  const first = config.googleAccounts[0];
  if (first) return { id: first.id, label: first.label, color: first.color };
  return { id: 'local', label: 'Local Calendar', color: DEMO_FAMILY_COLOR };
}

function isOAuthReady(config: AppConfig, account: GoogleAccountConfig | undefined): boolean {
  return Boolean(
    account && account.refreshToken && config.googleClientId && config.googleClientSecret,
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function dateKeyFromParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function formatDateKey(date: Date): string {
  return dateKeyFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return dateKey;
  date.setUTCDate(date.getUTCDate() + days);
  return dateKeyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function parseIcsDate(rawValue: string): ParsedIcsDate | null {
  const raw = rawValue.trim();
  if (raw === '') return null;

  const dateMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    if (!isValidDateParts(year, month, day)) return null;
    return { iso: dateKeyFromParts(year, month, day), allDay: true };
  }

  const dateTimeMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(raw);
  if (!dateTimeMatch) return null;
  const year = Number(dateTimeMatch[1]);
  const month = Number(dateTimeMatch[2]);
  const day = Number(dateTimeMatch[3]);
  const hour = Number(dateTimeMatch[4]);
  const minute = Number(dateTimeMatch[5]);
  const second = dateTimeMatch[6] ? Number(dateTimeMatch[6]) : 0;
  if (!isValidDateParts(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 60) return null;

  const date = dateTimeMatch[7]
    ? new Date(Date.UTC(year, month - 1, day, hour, minute, second))
    : new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(date.getTime())) return null;
  return { iso: date.toISOString(), allDay: false };
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\([\\,;nN])/g, (_match, char: string) => {
    if (char === 'n' || char === 'N') return '\n';
    return char;
  });
}

function parsePropertyLine(line: string): IcsProperty | null {
  const colonIndex = line.indexOf(':');
  if (colonIndex <= 0) return null;
  const rawName = line.slice(0, colonIndex);
  const value = line.slice(colonIndex + 1);
  const segments = rawName.split(';');
  const name = (segments[0] ?? '').trim().toUpperCase();
  if (name === '') return null;
  const params: Record<string, string> = {};
  for (const segment of segments.slice(1)) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) continue;
    params[segment.slice(0, eqIndex).trim().toUpperCase()] = segment.slice(eqIndex + 1).trim();
  }
  return { name, params, value };
}

function buildIcsEvent(
  props: Map<string, IcsProperty>,
  account: GoogleAccountConfig,
  fallbackIndex: number,
): CalendarEventItem | null {
  const status = props.get('STATUS')?.value.trim().toUpperCase();
  if (status === 'CANCELLED') return null;

  const startProp = props.get('DTSTART');
  if (!startProp) return null;
  const start = parseIcsDate(startProp.value);
  if (!start) return null;

  const endProp = props.get('DTEND');
  const end = endProp ? parseIcsDate(endProp.value) : null;

  let endIso: string;
  if (end) {
    endIso = end.iso;
  } else if (start.allDay) {
    endIso = addDaysToDateKey(start.iso, 1);
  } else {
    endIso = new Date(new Date(start.iso).getTime() + HOUR_MS).toISOString();
  }

  if (start.allDay) {
    if (endIso <= start.iso) endIso = addDaysToDateKey(start.iso, 1);
  } else if (Date.parse(endIso) <= Date.parse(start.iso)) {
    endIso = new Date(Date.parse(start.iso) + HOUR_MS).toISOString();
  }

  const summaryProp = props.get('SUMMARY');
  const title = (summaryProp ? unescapeIcsText(summaryProp.value) : '').trim() || '(No title)';
  const locationProp = props.get('LOCATION');
  const location = locationProp ? unescapeIcsText(locationProp.value).trim() : '';
  const descriptionProp = props.get('DESCRIPTION');
  const description = descriptionProp ? unescapeIcsText(descriptionProp.value).trim() : '';
  const uid = props.get('UID')?.value.trim() || `ics-${fallbackIndex}-${start.iso}`;

  const event: CalendarEventItem = {
    id: `${account.id}:${uid}`,
    accountId: account.id,
    accountLabel: account.label,
    color: account.color,
    title,
    start: start.iso,
    end: endIso,
    allDay: start.allDay,
  };
  if (location) event.location = location;
  if (description) event.description = description;
  return event;
}

export function parseIcsEvents(icsText: string, account: GoogleAccountConfig): CalendarEventItem[] {
  if (typeof icsText !== 'string' || icsText.trim() === '') return [];
  const unfolded = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');

  const events: CalendarEventItem[] = [];
  let currentProps: Map<string, IcsProperty> | null = null;
  let eventIndex = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') continue;
    const property = parsePropertyLine(line);
    if (!property) continue;

    if (property.name === 'BEGIN' && property.value.trim().toUpperCase() === 'VEVENT') {
      currentProps = new Map();
      continue;
    }
    if (property.name === 'END' && property.value.trim().toUpperCase() === 'VEVENT') {
      if (currentProps) {
        const event = buildIcsEvent(currentProps, account, eventIndex);
        eventIndex += 1;
        if (event) events.push(event);
      }
      currentProps = null;
      continue;
    }
    if (currentProps && !currentProps.has(property.name)) {
      currentProps.set(property.name, property);
    }
  }

  events.sort((a, b) => {
    const delta = Date.parse(a.start) - Date.parse(b.start);
    if (Number.isNaN(delta) || delta === 0) return a.title.localeCompare(b.title);
    return delta;
  });
  return events;
}

function redactSecrets(message: string, secrets: Array<string | undefined>): string {
  let result = message;
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    result = result.split(secret).join('[redacted]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) result = result.split(encoded).join('[redacted]');
  }
  return result;
}

async function refreshGoogleAccessToken(config: AppConfig, refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Google token refresh failed with status ${response.status}`);
  }
  const payload = (await response.json()) as TokenResponse;
  if (typeof payload.access_token !== 'string' || payload.access_token === '') {
    throw new Error('Google token refresh response did not include an access token');
  }
  return payload.access_token;
}

function normalizeGoogleEvent(
  item: GoogleCalendarEvent,
  account: GoogleAccountConfig,
  fallbackIndex: number,
): CalendarEventItem | null {
  if (!item || item.status === 'cancelled') return null;
  const startRaw = item.start?.dateTime ?? item.start?.date;
  if (typeof startRaw !== 'string' || startRaw === '') return null;

  const allDay = !item.start?.dateTime;
  let startIso: string;
  let endIso: string;

  if (allDay) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startRaw)) return null;
    startIso = startRaw;
    const endDate = item.end?.date;
    endIso = typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate > startIso
      ? endDate
      : addDaysToDateKey(startIso, 1);
  } else {
    const parsedStart = new Date(startRaw);
    if (Number.isNaN(parsedStart.getTime())) return null;
    startIso = parsedStart.toISOString();
    const endRaw = item.end?.dateTime ?? item.end?.date;
    const parsedEnd = typeof endRaw === 'string' ? new Date(endRaw) : null;
    endIso = parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd.getTime() > parsedStart.getTime()
      ? parsedEnd.toISOString()
      : new Date(parsedStart.getTime() + HOUR_MS).toISOString();
  }

  const title = (typeof item.summary === 'string' ? item.summary : '').trim() || '(No title)';
  const location = typeof item.location === 'string' ? item.location.trim() : '';
  const description = typeof item.description === 'string' ? item.description.trim() : '';
  const idSuffix = typeof item.id === 'string' && item.id !== '' ? item.id : `event-${fallbackIndex}-${startIso}`;

  const event: CalendarEventItem = {
    id: `${account.id}:${idSuffix}`,
    accountId: account.id,
    accountLabel: account.label,
    color: account.color,
    title,
    start: startIso,
    end: endIso,
    allDay,
  };
  if (location) event.location = location;
  if (description) event.description = description;
  if (typeof item.htmlLink === 'string' && item.htmlLink !== '') event.htmlLink = item.htmlLink;
  return event;
}

async function fetchGoogleEvents(
  config: AppConfig,
  account: GoogleAccountConfig,
  refreshToken: string,
): Promise<CalendarEventItem[]> {
  const accessToken = await refreshGoogleAccessToken(config, refreshToken);
  const now = Date.now();
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: new Date(now - 30 * DAY_MS).toISOString(),
    timeMax: new Date(now + 60 * DAY_MS).toISOString(),
    maxResults: '250',
  });
  const calendarId = encodeURIComponent(account.calendarId || 'primary');
  const url = `${GOOGLE_CALENDAR_API_BASE}/${calendarId}/events?${params.toString()}`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Google Calendar request failed with status ${response.status}`);
  }
  const payload = (await response.json()) as GoogleEventsResponse;
  const items = Array.isArray(payload.items) ? payload.items : [];
  const events: CalendarEventItem[] = [];
  items.forEach((item, index) => {
    const event = normalizeGoogleEvent(item, account, index);
    if (event) events.push(event);
  });
  events.sort((a, b) => {
    const delta = Date.parse(a.start) - Date.parse(b.start);
    if (Number.isNaN(delta) || delta === 0) return a.title.localeCompare(b.title);
    return delta;
  });
  return events;
}

async function fetchIcsEvents(account: GoogleAccountConfig): Promise<CalendarEventItem[]> {
  if (!account.icsUrl) throw new Error('Missing iCal URL');
  const url = account.icsUrl.replace(/^webcal:\/\//i, 'https://');
  const response = await fetch(url, {
    headers: { Accept: 'text/calendar, text/plain, */*' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`iCalendar request failed with status ${response.status}`);
  }
  const text = await response.text();
  return parseIcsEvents(text, account);
}

function demoEvent(
  key: string,
  account: { id: string; label: string; color: string },
  title: string,
  timing: { start: string; end: string },
  allDay: boolean,
  details: { location?: string; description?: string } = {},
): CalendarEventItem {
  const event: CalendarEventItem = {
    id: `demo-${key}`,
    accountId: account.id,
    accountLabel: account.label,
    color: account.color,
    title,
    start: timing.start,
    end: timing.end,
    allDay,
    editable: true,
  };
  if (details.location) event.location = details.location;
  if (details.description) event.description = details.description;
  return event;
}

function buildDemoCalendar(now: Date): CalendarResponse {
  const syncedAt = now.toISOString();
  const family = { id: 'demo-family', label: 'Family Calendar', color: DEMO_FAMILY_COLOR };
  const work = { id: 'demo-work', label: 'Work & School', color: DEMO_WORK_COLOR };

  const accounts: CalendarAccountSummary[] = [
    {
      id: family.id,
      label: family.label,
      color: family.color,
      enabledByDefault: true,
      sourceType: 'demo',
      lastSyncedAt: syncedAt,
      status: 'demo',
    },
    {
      id: work.id,
      label: work.label,
      color: work.color,
      enabledByDefault: true,
      sourceType: 'demo',
      lastSyncedAt: syncedAt,
      status: 'demo',
    },
  ];

  const timed = (dayOffset: number, hour: number, minute: number, durationMinutes: number): { start: string; end: string } => {
    const start = new Date(now);
    start.setHours(hour, minute, 0, 0);
    start.setDate(start.getDate() + dayOffset);
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
    return { start: start.toISOString(), end: end.toISOString() };
  };

  const allDayTiming = (dayOffset: number, days = 1): { start: string; end: string } => {
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + dayOffset);
    const startKey = formatDateKey(date);
    return { start: startKey, end: addDaysToDateKey(startKey, days) };
  };

  const events: CalendarEventItem[] = [
    demoEvent('family-dinner', family, 'Family Dinner', timed(0, 17, 30, 90), false, { location: 'Home' }),
    demoEvent('grandma-birthday', family, "Grandma's Birthday", allDayTiming(1), true),
    demoEvent('pediatrician', family, 'Pediatrician Appointment', timed(2, 9, 0, 60), false, {
      location: 'Downtown Family Clinic',
    }),
    demoEvent('winter-family-trip', family, 'Winter Family Trip', allDayTiming(4, 3), true, {
      location: 'Mountain Cabin',
    }),
    demoEvent('soccer-practice', family, 'Soccer Practice', timed(4, 15, 30, 60), false, {
      location: 'Riverside Park',
    }),
    demoEvent('school-holiday', family, 'School Holiday - No Classes', allDayTiming(7), true),
    demoEvent('movie-night', family, 'Movie Night', timed(10, 18, 0, 120), false, { location: 'Living Room' }),
    demoEvent('school-dropoff', work, 'School Drop-off', timed(0, 8, 30, 30), false, {
      location: 'Maple Elementary',
    }),
    demoEvent('team-standup', work, 'Team Standup', timed(1, 10, 0, 30), false),
    demoEvent('parent-teacher', work, 'Parent-Teacher Meeting', timed(3, 13, 0, 45), false, { location: 'Room 12' }),
    demoEvent('science-fair', work, 'Science Fair', allDayTiming(5), true),
    demoEvent('quarterly-planning', work, 'Quarterly Planning', timed(9, 9, 0, 480), false, {
      location: 'Conference Room B',
    }),
  ];

  events.sort((a, b) => {
    const delta = Date.parse(a.start) - Date.parse(b.start);
    if (Number.isNaN(delta) || delta === 0) return a.title.localeCompare(b.title);
    return delta;
  });

  return { accounts, events, demoMode: true, lastSyncedAt: syncedAt };
}

function computeCacheKey(config: AppConfig): string {
  const fingerprint = {
    accounts: config.googleAccounts.map((account) => ({
      id: account.id,
      label: account.label,
      color: account.color,
      enabledByDefault: account.enabledByDefault,
      calendarId: account.calendarId,
      refreshToken: account.refreshToken ?? null,
      icsUrl: account.icsUrl ?? null,
    })),
    googleClientId: config.googleClientId,
    googleClientSecret: config.googleClientSecret,
  };
  return createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
}

async function fetchConfiguredCalendarData(config: AppConfig): Promise<CalendarResponse> {
  const lastSyncedAt = new Date().toISOString();
  const secrets: Array<string | undefined> = [config.googleClientSecret];
  for (const account of config.googleAccounts) secrets.push(account.refreshToken);

  const results = await Promise.all(
    config.googleAccounts.map(async (account) => {
      const oauthReady = Boolean(
        account.refreshToken && config.googleClientId && config.googleClientSecret,
      );
      const sourceType: CalendarSourceType = oauthReady ? 'google-oauth' : account.icsUrl ? 'ics' : 'google-oauth';
      const base: CalendarAccountSummary = {
        id: account.id,
        label: account.label,
        color: account.color,
        enabledByDefault: account.enabledByDefault,
        sourceType,
        lastSyncedAt: null,
        status: 'ok',
      };

      try {
        if (oauthReady && account.refreshToken) {
          const events = await fetchGoogleEvents(config, account, account.refreshToken);
          return {
            summary: { ...base, lastSyncedAt: new Date().toISOString(), status: 'ok' as const },
            events: events.map((event) => ({ ...event, editable: true })),
          };
        }
        if (account.icsUrl) {
          const events = await fetchIcsEvents(account);
          return {
            summary: { ...base, lastSyncedAt: new Date().toISOString(), status: 'ok' as const },
            events: events.map((event) => ({ ...event, editable: false })),
          };
        }
        const reason = account.refreshToken
          ? 'Missing Google OAuth client credentials'
          : 'Account is missing both a refresh token and an iCal URL';
        return {
          summary: { ...base, status: 'error' as const, error: reason },
          events: [] as CalendarEventItem[],
        };
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : 'Unknown calendar sync error';
        const safeMessage = redactSecrets(rawMessage, secrets).trim() || 'Calendar sync failed';
        return {
          summary: { ...base, status: 'error' as const, error: safeMessage },
          events: [] as CalendarEventItem[],
        };
      }
    }),
  );

  const accounts = results.map((result) => result.summary);
  const events = results.flatMap((result) => result.events);
  events.sort((a, b) => {
    const delta = Date.parse(a.start) - Date.parse(b.start);
    if (Number.isNaN(delta) || delta === 0) return a.title.localeCompare(b.title);
    return delta;
  });

  return { accounts, events, demoMode: false, lastSyncedAt };
}

async function mergeKioskCalendarData(
  config: AppConfig,
  base: CalendarResponse,
): Promise<CalendarResponse> {
  const store = getKioskStore();
  const deleted = new Set(store.deletedEventIds);

  let mealEvents: CalendarEventItem[] = [];
  try {
    const mealPlan = await getMealPlanItemsForCalendar(config);
    mealEvents = mealPlan.map(mealPlanItemToCalendarEvent);
  } catch {
    mealEvents = [];
  }

  const combined: CalendarEventItem[] = [
    ...base.events,
    ...store.localEvents.map((event) => ({
      ...event,
      editable: event.editable ?? true,
    })),
    ...mealEvents,
  ];

  const events: CalendarEventItem[] = [];
  const seen = new Set<string>();
  for (const event of combined) {
    if (deleted.has(event.id)) continue;
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const override = store.eventOverrides[event.id];
    const merged: CalendarEventItem = override ? { ...event, ...override, id: event.id } : { ...event };
    events.push(merged);
  }

  events.sort((a, b) => {
    const delta = Date.parse(a.start) - Date.parse(b.start);
    if (Number.isNaN(delta) || delta === 0) return a.title.localeCompare(b.title);
    return delta;
  });

  const accounts = [...base.accounts];
  if (!accounts.some((account) => account.id === MEALIE_ACCOUNT_ID)) {
    accounts.push({
      id: MEALIE_ACCOUNT_ID,
      label: MEALIE_ACCOUNT_LABEL,
      color: MEALIE_COLOR,
      enabledByDefault: true,
      sourceType: 'demo',
      lastSyncedAt: base.lastSyncedAt,
      status: 'ok',
    });
  }

  return { ...base, accounts, events };
}

export async function getCalendarData(config: AppConfig, forceRefresh = false): Promise<CalendarResponse> {
  const now = Date.now();
  const cacheKey = computeCacheKey(config);
  if (!forceRefresh && calendarCache && calendarCache.key === cacheKey && calendarCache.expiresAt > now) {
    return calendarCache.data;
  }

  const base =
    config.googleAccounts.length === 0
      ? buildDemoCalendar(new Date(now))
      : await fetchConfiguredCalendarData(config);
  const data = await mergeKioskCalendarData(config, base);

  const ttl = config.calendarSyncIntervalMs > 0 ? config.calendarSyncIntervalMs : 300000;
  calendarCache = { key: cacheKey, data, expiresAt: Date.now() + ttl };
  return data;
}

async function createGoogleEvent(
  config: AppConfig,
  account: GoogleAccountConfig,
  input: CreateCalendarEventInput,
  timing: { start: string; end: string; allDay: boolean },
): Promise<CalendarEventItem | null> {
  const refreshToken = account.refreshToken;
  if (!refreshToken) return null;
  try {
    const accessToken = await refreshGoogleAccessToken(config, refreshToken);
    const body: Record<string, unknown> = { summary: input.title.trim() };
    if (input.location?.trim()) body.location = input.location.trim();
    if (input.description?.trim()) body.description = input.description.trim();
    if (timing.allDay) {
      body.start = { date: timing.start };
      body.end = { date: timing.end };
    } else {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      body.start = { dateTime: timing.start, timeZone };
      body.end = { dateTime: timing.end, timeZone };
    }
    const calendarId = encodeURIComponent(account.calendarId || 'primary');
    const response = await fetch(`${GOOGLE_CALENDAR_API_BASE}/${calendarId}/events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as GoogleCalendarEvent;
    const normalized = normalizeGoogleEvent(payload, account, 0);
    return normalized ? { ...normalized, editable: true } : null;
  } catch {
    return null;
  }
}

async function patchGoogleEvent(
  config: AppConfig,
  account: GoogleAccountConfig,
  googleEventId: string,
  event: CalendarEventItem,
): Promise<CalendarEventItem | null> {
  const refreshToken = account.refreshToken;
  if (!refreshToken) return null;
  try {
    const accessToken = await refreshGoogleAccessToken(config, refreshToken);
    const body: Record<string, unknown> = { summary: event.title };
    if (event.location !== undefined) body.location = event.location;
    if (event.description !== undefined) body.description = event.description;
    if (event.allDay) {
      body.start = { date: event.start };
      body.end = { date: event.end };
    } else {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      body.start = { dateTime: event.start, timeZone };
      body.end = { dateTime: event.end, timeZone };
    }
    const calendarId = encodeURIComponent(account.calendarId || 'primary');
    const response = await fetch(
      `${GOOGLE_CALENDAR_API_BASE}/${calendarId}/events/${encodeURIComponent(googleEventId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as GoogleCalendarEvent;
    const normalized = normalizeGoogleEvent(payload, account, 0);
    return normalized ? { ...normalized, editable: true } : null;
  } catch {
    return null;
  }
}

async function deleteGoogleEvent(
  config: AppConfig,
  account: GoogleAccountConfig,
  googleEventId: string,
): Promise<boolean> {
  const refreshToken = account.refreshToken;
  if (!refreshToken) return false;
  try {
    const accessToken = await refreshGoogleAccessToken(config, refreshToken);
    const calendarId = encodeURIComponent(account.calendarId || 'primary');
    const response = await fetch(
      `${GOOGLE_CALENDAR_API_BASE}/${calendarId}/events/${encodeURIComponent(googleEventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    return response.ok || response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
}

export async function createCalendarEvent(
  config: AppConfig,
  input: CreateCalendarEventInput,
): Promise<CalendarEventItem> {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  if (!title) throw new CalendarInputError('title is required');
  let endDate: string | undefined;
  if (typeof input.endDate === 'string' && input.endDate.trim() !== '') {
    const trimmedEndDate = input.endDate.trim();
    if (!isValidDateKey(trimmedEndDate)) {
      throw new CalendarInputError('endDate must be a valid YYYY-MM-DD date');
    }
    endDate = trimmedEndDate;
  }
  const timing = buildEventTiming({
    date: typeof input.date === 'string' ? input.date : '',
    endDate,
    allDay: Boolean(input.allDay),
    startTime: input.startTime,
    endTime: input.endTime,
  });
  if (!timing) throw new CalendarInputError('date must be a valid YYYY-MM-DD date');

  const requestedAccountId =
    typeof input.accountId === 'string' && input.accountId.trim() !== ''
      ? input.accountId.trim()
      : undefined;
  if (requestedAccountId) {
    const account = config.googleAccounts.find((entry) => entry.id === requestedAccountId);
    if (isOAuthReady(config, account) && account) {
      const created = await createGoogleEvent(
        config,
        account,
        {
          ...input,
          title,
          date: typeof input.date === 'string' ? input.date : '',
        },
        timing,
      );
      if (created) {
        clearCalendarCache();
        return created;
      }
    }
  }

  const resolved = resolveLocalAccount(config, requestedAccountId);
  const event: CalendarEventItem = {
    id: `local-${randomUUID()}`,
    accountId: resolved.id,
    accountLabel: resolved.label,
    color: resolved.color,
    title,
    start: timing.start,
    end: timing.end,
    allDay: timing.allDay,
    editable: true,
    kind: 'calendar',
  };
  if (typeof input.location === 'string' && input.location.trim() !== '') {
    event.location = input.location.trim();
  }
  if (typeof input.description === 'string' && input.description.trim() !== '') {
    event.description = input.description.trim();
  }

  updateKioskStore((store) => {
    store.localEvents.push(event);
  });
  clearCalendarCache();
  return event;
}

export async function updateCalendarEvent(
  config: AppConfig,
  eventId: string,
  input: UpdateCalendarEventInput,
): Promise<CalendarEventItem | null> {
  const id = typeof eventId === 'string' ? eventId.trim() : '';
  if (!id) return null;

  if (id.startsWith('mealie-')) {
    const planId = id.slice('mealie-'.length);
    if (!planId) return null;
    const items = await getMealPlanItemsForCalendar(config).catch(() => []);
    const existingPlan =
      items.find((item) => item.id === planId) ??
      getKioskStore().localMealPlans.find((item) => item.id === planId);
    if (!existingPlan) return null;
    const requestedDate =
      typeof input.date === 'string' && input.date.trim() !== ''
        ? input.date.trim()
        : existingPlan.date;
    if (!isValidDateKey(requestedDate)) {
      throw new CalendarInputError('date must be a valid YYYY-MM-DD date');
    }
    let moved = existingPlan;
    if (requestedDate !== existingPlan.date) {
      const result = await moveMealieMealPlan(config, planId, requestedDate);
      if (!result) return null;
      moved = result;
    }
    let event = mealPlanItemToCalendarEvent(moved);
    const override: Partial<CalendarEventItem> = {};
    let hasOverride = false;
    if (input.title !== undefined) {
      const title = input.title.trim();
      if (!title) throw new CalendarInputError('title cannot be empty');
      override.title = title;
      hasOverride = true;
    }
    if (input.description !== undefined) {
      override.description = input.description.trim();
      hasOverride = true;
    }
    if (hasOverride) {
      updateKioskStore((store) => {
        store.eventOverrides[id] = { ...(store.eventOverrides[id] ?? {}), ...override };
      });
      event = { ...event, ...override };
    }
    clearCalendarCache();
    return event;
  }

  const store = getKioskStore();
  const localEvent = store.localEvents.find((event) => event.id === id);
  if (localEvent) {
    const defaults = timingDefaultsFromEvent(localEvent);
    const requestedDate =
      typeof input.date === 'string' && input.date.trim() !== ''
        ? input.date.trim()
        : defaults.date;
    const endDate = resolveUpdateEndDate(input.endDate, requestedDate, defaults);
    const timing = buildEventTiming({
      date: requestedDate,
      endDate,
      allDay: input.allDay ?? defaults.allDay,
      startTime: input.startTime ?? defaults.startTime,
      endTime: input.endTime ?? defaults.endTime,
    });
    if (!timing) throw new CalendarInputError('date must be a valid YYYY-MM-DD date');

    let title = localEvent.title;
    if (input.title !== undefined) {
      title = input.title.trim();
      if (!title) throw new CalendarInputError('title cannot be empty');
    }
    const updated: CalendarEventItem = {
      ...localEvent,
      title,
      start: timing.start,
      end: timing.end,
      allDay: timing.allDay,
    };
    if (input.location !== undefined) {
      if (input.location.trim() === '') delete updated.location;
      else updated.location = input.location.trim();
    }
    if (input.description !== undefined) {
      if (input.description.trim() === '') delete updated.description;
      else updated.description = input.description.trim();
    }
    if (typeof input.accountId === 'string' && input.accountId.trim() !== '') {
      const resolved = resolveLocalAccount(config, input.accountId);
      updated.accountId = resolved.id;
      updated.accountLabel = resolved.label;
      updated.color = resolved.color;
    }

    updateKioskStore((data) => {
      const index = data.localEvents.findIndex((event) => event.id === id);
      if (index >= 0) data.localEvents[index] = updated;
    });
    clearCalendarCache();
    return updated;
  }

  const data = await getCalendarData(config);
  const existing = data.events.find((event) => event.id === id);
  if (!existing) return null;

  const defaults = timingDefaultsFromEvent(existing);
  const requestedDate =
    typeof input.date === 'string' && input.date.trim() !== ''
      ? input.date.trim()
      : defaults.date;
  const endDate = resolveUpdateEndDate(input.endDate, requestedDate, defaults);
  const timing = buildEventTiming({
    date: requestedDate,
    endDate,
    allDay: input.allDay ?? defaults.allDay,
    startTime: input.startTime ?? defaults.startTime,
    endTime: input.endTime ?? defaults.endTime,
  });
  if (!timing) throw new CalendarInputError('date must be a valid YYYY-MM-DD date');

  const merged: CalendarEventItem = {
    ...existing,
    start: timing.start,
    end: timing.end,
    allDay: timing.allDay,
  };
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) throw new CalendarInputError('title cannot be empty');
    merged.title = title;
  }
  if (input.location !== undefined) {
    if (input.location.trim() === '') delete merged.location;
    else merged.location = input.location.trim();
  }
  if (input.description !== undefined) {
    if (input.description.trim() === '') delete merged.description;
    else merged.description = input.description.trim();
  }

  const colonIndex = id.indexOf(':');
  if (colonIndex > 0) {
    const accountId = id.slice(0, colonIndex);
    const googleEventId = id.slice(colonIndex + 1);
    const account = config.googleAccounts.find((entry) => entry.id === accountId);
    if (isOAuthReady(config, account) && account) {
      const patched = await patchGoogleEvent(config, account, googleEventId, merged);
      if (patched) {
        clearCalendarCache();
        return patched;
      }
    }
  }

  const override: Partial<CalendarEventItem> = {
    title: merged.title,
    start: merged.start,
    end: merged.end,
    allDay: merged.allDay,
    editable: true,
  };
  if (merged.location !== undefined) override.location = merged.location;
  if (merged.description !== undefined) override.description = merged.description;

  updateKioskStore((dataStore) => {
    dataStore.eventOverrides[id] = {
      ...(dataStore.eventOverrides[id] ?? {}),
      ...override,
    };
  });
  clearCalendarCache();
  return { ...merged, ...override };
}

export async function deleteCalendarEvent(
  config: AppConfig,
  eventId: string,
): Promise<boolean> {
  const id = typeof eventId === 'string' ? eventId.trim() : '';
  if (!id) return false;

  if (id.startsWith('mealie-')) {
    const ok = await deleteMealieMealPlan(config, id.slice('mealie-'.length));
    clearCalendarCache();
    return ok;
  }

  if (id.startsWith('local-')) {
    const existed = getKioskStore().localEvents.some((event) => event.id === id);
    if (!existed) return false;
    updateKioskStore((store) => {
      store.localEvents = store.localEvents.filter((event) => event.id !== id);
      delete store.eventOverrides[id];
    });
    clearCalendarCache();
    return true;
  }

  const colonIndex = id.indexOf(':');
  if (colonIndex > 0) {
    const accountId = id.slice(0, colonIndex);
    const googleEventId = id.slice(colonIndex + 1);
    const account = config.googleAccounts.find((entry) => entry.id === accountId);
    if (isOAuthReady(config, account) && account) {
      const deleted = await deleteGoogleEvent(config, account, googleEventId);
      if (deleted) {
        clearCalendarCache();
        return true;
      }
    }
  }

  const data = await getCalendarData(config);
  const exists =
    data.events.some((event) => event.id === id) ||
    getKioskStore().deletedEventIds.includes(id);
  if (!exists) return false;

  updateKioskStore((store) => {
    if (!store.deletedEventIds.includes(id)) store.deletedEventIds.push(id);
  });
  clearCalendarCache();
  return true;
}

export function buildGoogleAuthUrl(config: AppConfig): string | null {
  if (!config.googleClientId || !config.googleRedirectUri) return null;
  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: config.googleRedirectUri,
    response_type: 'code',
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(
  config: AppConfig,
  code: string,
): Promise<{ refreshToken?: string; accessToken?: string; scope?: string }> {
  if (!config.googleClientId || !config.googleClientSecret) {
    throw new Error('Google OAuth client is not configured');
  }
  const trimmedCode = typeof code === 'string' ? code.trim() : '';
  if (trimmedCode === '') {
    throw new Error('Authorization code is required');
  }

  const body = new URLSearchParams({
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    code: trimmedCode,
    grant_type: 'authorization_code',
    redirect_uri: config.googleRedirectUri,
  });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const errorPayload = (await response.json()) as { error?: unknown; error_description?: unknown };
      if (typeof errorPayload.error === 'string') {
        detail =
          typeof errorPayload.error_description === 'string'
            ? `: ${errorPayload.error} (${errorPayload.error_description})`
            : `: ${errorPayload.error}`;
      }
    } catch {
      detail = '';
    }
    const safeDetail = redactSecrets(detail, [config.googleClientSecret]);
    throw new Error(`Google token exchange failed with status ${response.status}${safeDetail}`);
  }

  const payload = (await response.json()) as TokenResponse;
  const result: { refreshToken?: string; accessToken?: string; scope?: string } = {};
  if (typeof payload.refresh_token === 'string' && payload.refresh_token !== '') {
    result.refreshToken = payload.refresh_token;
  }
  if (typeof payload.access_token === 'string' && payload.access_token !== '') {
    result.accessToken = payload.access_token;
  }
  if (typeof payload.scope === 'string' && payload.scope !== '') {
    result.scope = payload.scope;
  }
  return result;
}
