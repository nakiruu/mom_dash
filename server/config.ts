import { randomBytes } from 'node:crypto';

export interface GoogleAccountConfig {
  id: string;
  label: string;
  color: string;
  enabledByDefault: boolean;
  calendarId: string;
  refreshToken?: string;
  icsUrl?: string;
}

export interface AppConfig {
  port: number;
  adminPin: string;
  sessionSecret: string;
  calendarSyncIntervalMs: number;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  googleAccounts: GoogleAccountConfig[];
  mealieUrl: string;
  mealieApiToken: string;
  mealieTimeoutMs: number;
  weatherLocation: string;
  weatherLat: number;
  weatherLon: number;
  weatherUnit: 'celsius' | 'fahrenheit';
  weatherSyncIntervalMs: number;
  weatherConfigured: boolean;
  radrviewUrl: string;
  radarDefaultZoom: number;
  sportsDemoMode: '' | 'live' | 'upcoming';
}

const DEFAULT_ACCOUNT_COLORS = ['#04b488', '#3b82f6', '#8b5cf6', '#d97706', '#ec4899'];
const MAX_INDEXED_ACCOUNTS = 20;
const fallbackSessionSecret = randomBytes(32).toString('hex');

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return fallback;
  if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return fallback;
}

function readString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseClampedInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function colorForIndex(index: number): string {
  return DEFAULT_ACCOUNT_COLORS[index % DEFAULT_ACCOUNT_COLORS.length] ?? '#04b488';
}

function buildAccount(
  index: number,
  fields: {
    id?: string;
    label?: string;
    color?: string;
    enabledByDefault?: boolean;
    calendarId?: string;
    refreshToken?: string;
    icsUrl?: string;
  },
): GoogleAccountConfig {
  const account: GoogleAccountConfig = {
    id: fields.id ?? `google-${index}`,
    label: fields.label ?? `Calendar ${index}`,
    color: fields.color ?? colorForIndex(index - 1),
    enabledByDefault: fields.enabledByDefault ?? true,
    calendarId: fields.calendarId ?? 'primary',
  };
  if (fields.refreshToken) account.refreshToken = fields.refreshToken;
  if (fields.icsUrl) account.icsUrl = fields.icsUrl;
  return account;
}

function parseIndexedAccounts(env: NodeJS.ProcessEnv): GoogleAccountConfig[] {
  const accounts: GoogleAccountConfig[] = [];
  for (let index = 1; index <= MAX_INDEXED_ACCOUNTS; index += 1) {
    const prefix = `GOOGLE_ACCOUNT_${index}_`;
    const label = readString(env[`${prefix}LABEL`]);
    const calendarId = readString(env[`${prefix}CALENDAR_ID`]);
    const refreshToken = readString(env[`${prefix}REFRESH_TOKEN`]);
    const icsUrl = readString(env[`${prefix}ICS_URL`]);
    const color = readString(env[`${prefix}COLOR`]);
    const enabled = env[`${prefix}ENABLED`];
    const hasAnyValue = Boolean(label || calendarId || refreshToken || icsUrl || color || readString(enabled));
    if (!hasAnyValue) continue;

    accounts.push(
      buildAccount(index, {
        id: `google-${index}`,
        label,
        color,
        enabledByDefault: parseBoolean(enabled, true),
        calendarId,
        refreshToken,
        icsUrl,
      }),
    );
  }
  return accounts;
}

function parseAccounts(env: NodeJS.ProcessEnv): GoogleAccountConfig[] {
  const indexed = parseIndexedAccounts(env);
  const raw = (env.GOOGLE_CALENDAR_ACCOUNTS ?? '').trim();
  if (raw === '') return indexed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return indexed;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return indexed;

  const hasObjectEntry = parsed.some((entry) => typeof entry === 'object' && entry !== null);
  if (hasObjectEntry) {
    const accounts: GoogleAccountConfig[] = [];
    parsed.forEach((entry, position) => {
      if (typeof entry !== 'object' || entry === null) return;
      const record = entry as Record<string, unknown>;
      const fallbackNumber = Number(readString(record.id)?.replace(/^google-/, '') ?? '') || position + 1;
      const rawEnabled = record.enabledByDefault ?? record.enabled;
      accounts.push(
        buildAccount(fallbackNumber, {
          id: readString(record.id),
          label: readString(record.label),
          color: readString(record.color),
          enabledByDefault: typeof rawEnabled === 'boolean' ? rawEnabled : parseBoolean(readString(rawEnabled), true),
          calendarId: readString(record.calendarId),
          refreshToken: readString(record.refreshToken),
          icsUrl: readString(record.icsUrl),
        }),
      );
    });
    return accounts;
  }

  const selected = new Set(
    parsed
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (typeof entry === 'number') return String(entry);
        return '';
      })
      .filter((entry) => entry !== ''),
  );
  if (selected.size === 0) return indexed;

  return indexed.filter((account) => {
    const numericIndex = account.id.replace(/^google-/, '');
    return selected.has(account.id) || selected.has(numericIndex);
  });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT) || 3001,
    adminPin: readString(env.ADMIN_PIN) ?? readString(env.ADMIN_PASSWORD) ?? '1234',
    sessionSecret: env.SESSION_SECRET || fallbackSessionSecret,
    calendarSyncIntervalMs: Number(env.CALENDAR_SYNC_INTERVAL_MS) || 300000,
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    googleRedirectUri: env.GOOGLE_REDIRECT_URI || '',
    googleAccounts: parseAccounts(env),
    mealieUrl: (env.MEALIE_URL || '').replace(/\/+$/, ''),
    mealieApiToken: env.MEALIE_API_TOKEN || '',
    mealieTimeoutMs: Number(env.MEALIE_TIMEOUT_MS) || 8000,
    weatherLocation: env.WEATHER_LOCATION || 'Home',
    weatherLat: parseNumber(env.WEATHER_LAT, 40.7128),
    weatherLon: parseNumber(env.WEATHER_LON, -74.006),
    weatherUnit: env.WEATHER_UNIT?.trim().toLowerCase() === 'celsius' ? 'celsius' : 'fahrenheit',
    weatherSyncIntervalMs: Number(env.WEATHER_SYNC_INTERVAL_MS) || 900000,
    weatherConfigured: Boolean(env.WEATHER_LAT && env.WEATHER_LON),
    radrviewUrl: (env.RADRVIEW_URL || '').trim().replace(/\/+$/, ''),
    radarDefaultZoom: parseClampedInt(env.RADAR_DEFAULT_ZOOM, 7, 4, 10),
    sportsDemoMode: parseSportsDemoMode(env.SPORTS_DEMO_MODE),
  };
}

function parseSportsDemoMode(value: string | undefined): '' | 'live' | 'upcoming' {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === 'live' || normalized === 'upcoming') return normalized;
  return '';
}
