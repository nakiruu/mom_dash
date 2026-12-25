import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type {
  CalendarEventItem,
  DolphinsGameStatus,
  ImportMealieRecipeResponse,
  MealieDashboardResponse,
  MealieMealPlanItem,
  MealieRecipeDetail,
  NewsFeedResponse,
  NewsSource,
  RecipeFeedResponse,
  RecipeFeedSource,
  WeatherRadarResponse,
  WeatherResponse,
} from '../../shared/types.js';
import { loadConfig, type AppConfig, type GoogleAccountConfig } from '../config.js';
import {
  ADMIN_COOKIE_NAME,
  signSessionToken,
  verifyAdminPin,
  verifySessionToken,
} from '../middleware/auth.js';
import {
  clearCalendarCache,
  createCalendarEvent,
  getCalendarData,
  parseIcsEvents,
  updateCalendarEvent,
} from '../services/googleCalendar.js';
import {
  getMealieDashboard,
  getMealieRecipeDetail,
  getMealPlanItemsForCalendar,
  moveMealieMealPlan,
  scheduleMealieMealPlan,
  deleteMealieMealPlan,
} from '../services/mealie.js';
import {
  DEFAULT_RECIPE_SOURCES,
  getKioskStore,
  resetKioskStore,
} from '../services/kioskStore.js';
import {
  clearMrmsTileCache,
  clearRadarCache,
  clearWeatherCache,
  fetchMrmsTile,
  fetchRadrviewTile,
  getWeatherForecast,
  getWeatherRadar,
  mapWeatherCode,
  parseMrmsCapabilitiesTimes,
  tileToMercatorBbox,
} from '../services/weather.js';
import {
  clearSportsCache,
  getDolphinsStatus,
  parseDolphinsFromScoreboard,
} from '../services/sports.js';
import {
  addCustomNewsSource,
  clearNewsCache,
  deleteNewsSource,
  getNewsFeed,
  getNewsSources,
  parseRssXml,
  toggleNewsSource,
} from '../services/news.js';
import {
  addCustomRecipeSource,
  clearRecipeFeedCache,
  deleteRecipeSource,
  getRecipeFeed,
  getRecipeSources,
  toggleRecipeSource,
} from '../services/recipeFeeds.js';
import {
  getStoredRecipeDetailByUrl,
  queryRecipeFeedItems,
  resetRecipeDb,
  saveScrapedRecipeDetail,
  upsertRecipeFeedItems,
} from '../services/recipeDb.js';
import { parseRssFeedItems } from '../services/rss.js';
import {
  clearRecipePreviewCache,
  extractRecipeFromHtml,
  parseIsoDuration,
} from '../services/recipeScraper.js';
import { createApp } from '../index.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({
      ADMIN_PIN: '1234',
      SESSION_SECRET: 'test-session-secret',
    }),
    ...overrides,
  };
}

describe('loadConfig', () => {
  it('uses document defaults when env is empty', () => {
    const config = loadConfig({});
    expect(config.port).toBe(3001);
    expect(config.adminPin).toBe('1234');
    expect(config.sessionSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(config.calendarSyncIntervalMs).toBe(300000);
    expect(config.googleClientId).toBe('');
    expect(config.googleClientSecret).toBe('');
    expect(config.googleRedirectUri).toBe('');
    expect(config.googleAccounts).toEqual([]);
    expect(config.mealieUrl).toBe('');
    expect(config.mealieApiToken).toBe('');
    expect(config.mealieTimeoutMs).toBe(8000);
  });

  it('reads explicit scalar env values', () => {
    const config = loadConfig({
      PORT: '4100',
      ADMIN_PIN: '4321',
      SESSION_SECRET: 'custom-secret',
      CALENDAR_SYNC_INTERVAL_MS: '12345',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:4100/callback',
      MEALIE_URL: 'https://mealie.example.com/',
      MEALIE_API_TOKEN: 'mealie-token',
      MEALIE_TIMEOUT_MS: '2500',
    });
    expect(config.port).toBe(4100);
    expect(config.adminPin).toBe('4321');
    expect(config.sessionSecret).toBe('custom-secret');
    expect(config.calendarSyncIntervalMs).toBe(12345);
    expect(config.googleClientId).toBe('client-id');
    expect(config.googleClientSecret).toBe('client-secret');
    expect(config.googleRedirectUri).toBe('http://localhost:4100/callback');
    expect(config.mealieApiToken).toBe('mealie-token');
    expect(config.mealieTimeoutMs).toBe(2500);
  });

  it('parses indexed GOOGLE_ACCOUNT_N_* variables', () => {
    const config = loadConfig({
      GOOGLE_ACCOUNT_1_LABEL: 'Family',
      GOOGLE_ACCOUNT_1_CALENDAR_ID: 'family@group.calendar.google.com',
      GOOGLE_ACCOUNT_1_REFRESH_TOKEN: 'refresh-1',
      GOOGLE_ACCOUNT_1_COLOR: '#111111',
      GOOGLE_ACCOUNT_2_ICS_URL: 'webcal://example.com/calendar.ics',
      GOOGLE_ACCOUNT_2_ENABLED: 'false',
    });
    expect(config.googleAccounts).toHaveLength(2);
    expect(config.googleAccounts[0]).toEqual({
      id: 'google-1',
      label: 'Family',
      color: '#111111',
      enabledByDefault: true,
      calendarId: 'family@group.calendar.google.com',
      refreshToken: 'refresh-1',
    });
    expect(config.googleAccounts[1]).toEqual({
      id: 'google-2',
      label: 'Calendar 2',
      color: '#3b82f6',
      enabledByDefault: false,
      calendarId: 'primary',
      icsUrl: 'webcal://example.com/calendar.ics',
    });
  });

  it('parses GOOGLE_CALENDAR_ACCOUNTS JSON object entries', () => {
    const accountsJson = JSON.stringify([
      {
        id: 'google-1',
        label: 'Work',
        color: '#abcdef',
        enabled: false,
        calendarId: 'work@example.com',
        refreshToken: 'tok',
      },
      {
        label: 'School',
        icsUrl: 'https://example.com/school.ics',
        enabledByDefault: true,
      },
    ]);
    const config = loadConfig({ GOOGLE_CALENDAR_ACCOUNTS: accountsJson });
    expect(config.googleAccounts).toHaveLength(2);
    expect(config.googleAccounts[0]).toMatchObject({
      id: 'google-1',
      label: 'Work',
      color: '#abcdef',
      enabledByDefault: false,
      calendarId: 'work@example.com',
      refreshToken: 'tok',
    });
    expect(config.googleAccounts[1]).toMatchObject({
      label: 'School',
      icsUrl: 'https://example.com/school.ics',
      enabledByDefault: true,
      calendarId: 'primary',
    });
  });

  it('filters indexed accounts when GOOGLE_CALENDAR_ACCOUNTS is a JSON list', () => {
    const config = loadConfig({
      GOOGLE_ACCOUNT_1_LABEL: 'One',
      GOOGLE_ACCOUNT_2_LABEL: 'Two',
      GOOGLE_ACCOUNT_3_LABEL: 'Three',
      GOOGLE_CALENDAR_ACCOUNTS: '["google-1","3"]',
    });
    expect(config.googleAccounts.map((a) => a.id)).toEqual(['google-1', 'google-3']);
  });

  it('falls back to indexed accounts for invalid JSON', () => {
    const config = loadConfig({
      GOOGLE_ACCOUNT_1_LABEL: 'One',
      GOOGLE_CALENDAR_ACCOUNTS: 'not-json',
    });
    expect(config.googleAccounts).toHaveLength(1);
    expect(config.googleAccounts[0]?.label).toBe('One');
  });

  it('strips trailing slashes from MEALIE_URL', () => {
    expect(loadConfig({ MEALIE_URL: 'https://mealie.example.com///' }).mealieUrl).toBe(
      'https://mealie.example.com',
    );
    expect(loadConfig({ MEALIE_URL: 'https://mealie.example.com/api/' }).mealieUrl).toBe(
      'https://mealie.example.com/api',
    );
  });
});

describe('weather config', () => {
  it('uses weather defaults when env is empty', () => {
    const config = loadConfig({});
    expect(config.weatherLocation).toBe('Home');
    expect(config.weatherLat).toBe(40.7128);
    expect(config.weatherLon).toBe(-74.006);
    expect(config.weatherUnit).toBe('fahrenheit');
    expect(config.weatherSyncIntervalMs).toBe(900000);
    expect(config.weatherConfigured).toBe(false);
    expect(config.radrviewUrl).toBe('');
    expect(config.radarDefaultZoom).toBe(7);
  });

  it('reads explicit weather env values', () => {
    const config = loadConfig({
      WEATHER_LOCATION: 'Paris',
      WEATHER_LAT: '48.8566',
      WEATHER_LON: '2.3522',
      WEATHER_UNIT: 'Celsius',
      WEATHER_SYNC_INTERVAL_MS: '600000',
    });
    expect(config.weatherLocation).toBe('Paris');
    expect(config.weatherLat).toBe(48.8566);
    expect(config.weatherLon).toBe(2.3522);
    expect(config.weatherUnit).toBe('celsius');
    expect(config.weatherSyncIntervalMs).toBe(600000);
    expect(config.weatherConfigured).toBe(true);
  });

  it('parses RADRVIEW_URL and clamps RADAR_DEFAULT_ZOOM', () => {
    const config = loadConfig({
      RADRVIEW_URL: '  https://radar.example.com///  ',
      RADAR_DEFAULT_ZOOM: '9',
    });
    expect(config.radrviewUrl).toBe('https://radar.example.com');
    expect(config.radarDefaultZoom).toBe(9);

    expect(loadConfig({ RADAR_DEFAULT_ZOOM: '2' }).radarDefaultZoom).toBe(4);
    expect(loadConfig({ RADAR_DEFAULT_ZOOM: '25' }).radarDefaultZoom).toBe(10);
    expect(loadConfig({ RADAR_DEFAULT_ZOOM: 'nope' }).radarDefaultZoom).toBe(7);
    expect(loadConfig({ RADAR_DEFAULT_ZOOM: '' }).radarDefaultZoom).toBe(7);
  });

  it('falls back for invalid coordinates and treats zero coordinates as configured', () => {    const invalid = loadConfig({ WEATHER_LAT: 'not-a-number', WEATHER_LON: 'nope' });
    expect(invalid.weatherLat).toBe(40.7128);
    expect(invalid.weatherLon).toBe(-74.006);
    expect(invalid.weatherConfigured).toBe(true);

    const zero = loadConfig({ WEATHER_LAT: '0', WEATHER_LON: '0' });
    expect(zero.weatherLat).toBe(0);
    expect(zero.weatherLon).toBe(0);
    expect(zero.weatherConfigured).toBe(true);
  });
});

const openMeteoFixture = {
  current: {
    time: '2026-12-24T13:15',
    temperature_2m: 68.4,
    relative_humidity_2m: 55.2,
    apparent_temperature: 66.2,
    weather_code: 2,
    wind_speed_10m: 8.3,
    wind_direction_10m: 245.4,
    surface_pressure: 1014.6,
  },
  hourly: {
    time: [
      '2026-12-24T12:00',
      '2026-12-24T13:00',
      '2026-12-24T14:00',
      '2026-12-24T15:00',
      '2026-12-24T16:00',
      '2026-12-24T17:00',
      '2026-12-24T18:00',
      '2026-12-24T19:00',
      '2026-12-24T20:00',
      '2026-12-24T21:00',
      '2026-12-24T22:00',
      '2026-12-24T23:00',
    ],
    temperature_2m: [67, 68.2, 70.4, 71, 70, 68, 66, 64, 62, 61, 60, 59],
    precipitation_probability: [10, 20, 15, 10, 5, 0, 0, 5, 10, 10, 15, 20],
    weather_code: [2, 2, 1, 0, 0, 1, 2, 3, 3, 2, 2, 1],
  },
  daily: {
    time: [
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
    ],
    weather_code: [2, 0, 1, 3, 61, 2, 0],
    temperature_2m_max: [71.2, 73, 70, 66, 62, 68, 72],
    temperature_2m_min: [58.4, 59, 57, 54, 50, 53, 56],
    precipitation_probability_max: [20, 0, 10, 30, 60, 20, 5],
    uv_index_max: [5.5, 4.2, 3.8, 2.1, 1.5, 3.0, 4.4],
    sunrise: [
      '2026-12-24T07:15',
      '2026-12-25T07:16',
      '2026-12-26T07:16',
      '2026-12-27T07:17',
      '2026-12-28T07:17',
      '2026-12-29T07:18',
      '2026-12-30T07:18',
    ],
    sunset: [
      '2026-12-24T16:45',
      '2026-12-25T16:46',
      '2026-12-26T16:47',
      '2026-12-27T16:48',
      '2026-12-28T16:49',
      '2026-12-29T16:50',
      '2026-12-30T16:51',
    ],
  },
};

describe('weather service', () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearWeatherCache();
  });

  it('maps WMO weather codes to condition kinds with fallback', () => {
    expect(mapWeatherCode(0)).toEqual({ condition: 'clear', conditionLabel: 'Clear' });
    expect(mapWeatherCode(2).condition).toBe('partly-cloudy');
    expect(mapWeatherCode(3).condition).toBe('cloudy');
    expect(mapWeatherCode(45).condition).toBe('fog');
    expect(mapWeatherCode(63).condition).toBe('rain');
    expect(mapWeatherCode(73).condition).toBe('snow');
    expect(mapWeatherCode(95).condition).toBe('storm');
    expect(mapWeatherCode(999)).toEqual({ condition: 'cloudy', conditionLabel: 'Cloudy' });
    expect(mapWeatherCode(-1).conditionLabel.length).toBeGreaterThan(0);
  });

  it('returns demo data without error when fetch is unmocked under VITEST', async () => {
    const config = makeConfig({
      weatherLat: 12.34,
      weatherLon: 56.78,
      weatherLocation: 'Testville',
    });
    const data = await getWeatherForecast(config, true);
    expect(data.demoMode).toBe(true);
    expect(data.error).toBeUndefined();
    expect(data.locationName).toBe('Testville');
    expect(data.latitude).toBe(12.34);
    expect(data.longitude).toBe(56.78);
    expect(data.unit).toBe('F');
    expect(data.hourly).toHaveLength(10);
    expect(data.daily).toHaveLength(7);
    expect(data.hourly[0]?.label).toBe('Now');
    expect(data.daily[0]?.dayLabel).toBe('Today');
    expect(data.current.windDirectionDeg).toBe(245);
  });

  it('falls back to demo data with an error when fetch fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    const config = makeConfig({ weatherLat: 11.11, weatherLon: 22.22 });
    const data = await getWeatherForecast(config, true);
    expect(data.demoMode).toBe(true);
    expect(data.error).toContain('network down');
    expect(data.hourly).toHaveLength(10);
    expect(data.daily).toHaveLength(7);
  });

  it('falls back to demo data with an error on non-OK HTTP responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 503 }));
    const config = makeConfig({ weatherLat: 1.5, weatherLon: 2.5 });
    const data = await getWeatherForecast(config, true);
    expect(data.demoMode).toBe(true);
    expect(data.error).toContain('503');
  });

  it('maps live Open-Meteo payloads into the response shape', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(openMeteoFixture), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const config = makeConfig({
      weatherLat: 40.7,
      weatherLon: -74,
      weatherLocation: 'Brooklyn',
    });
    const data = await getWeatherForecast(config, true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchSpy.mock.calls[0]?.[0] ?? '');
    expect(requestedUrl).toContain('latitude=40.7');
    expect(requestedUrl).toContain('longitude=-74');
    expect(requestedUrl).toContain('wind_direction_10m');
    expect(requestedUrl).toContain('temperature_unit=fahrenheit');
    expect(requestedUrl).toContain('wind_speed_unit=mph');
    expect(requestedUrl).toContain('forecast_days=7');
    expect(data.demoMode).toBe(false);
    expect(data.error).toBeUndefined();
    expect(data.locationName).toBe('Brooklyn');
    expect(data.latitude).toBe(40.7);
    expect(data.longitude).toBe(-74);
    expect(data.unit).toBe('F');
    expect(data.current).toMatchObject({
      temperature: 68,
      feelsLike: 66,
      condition: 'partly-cloudy',
      conditionLabel: 'Partly Cloudy',
      humidity: 55,
      windSpeed: 8,
      windDirectionDeg: 245,
      windUnit: 'mph',
      uvIndex: 5.5,
      precipitationProbability: 20,
      pressureHpa: 1015,
      sunrise: '7:15 AM',
      sunset: '4:45 PM',
    });
    expect(data.hourly).toHaveLength(10);
    expect(data.hourly[0]).toMatchObject({
      time: '2026-12-24T13:00',
      label: 'Now',
      temperature: 68,
      condition: 'partly-cloudy',
      precipitationProbability: 20,
    });
    expect(data.hourly[1]).toMatchObject({ label: '2 PM', temperature: 70 });
    expect(data.hourly[9]?.time).toBe('2026-12-24T22:00');
    expect(data.daily).toHaveLength(7);
    expect(data.daily[0]).toMatchObject({
      date: '2026-12-24',
      dayLabel: 'Today',
      condition: 'partly-cloudy',
      tempHigh: 71,
      tempLow: 58,
      precipitationProbability: 20,
    });
    expect(data.daily[1]?.dayLabel).toBe('Fri');
  });

  it('uses celsius unit when configured and caches until forceRefresh', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(openMeteoFixture), { status: 200 }),
    );
    const config = makeConfig({
      weatherLat: 48.85,
      weatherLon: 2.35,
      weatherUnit: 'celsius',
    });
    const first = await getWeatherForecast(config);
    expect(first.unit).toBe('C');
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toContain('temperature_unit=celsius');
    const second = await getWeatherForecast(config);
    expect(second).toBe(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await getWeatherForecast(config, true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('weather radar service', () => {
  beforeEach(() => {
    clearRadarCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearRadarCache();
  });

  it('returns a RadrView live frame when RADRVIEW_URL is configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const config = makeConfig({
      radrviewUrl: 'http://radar.local:8080',
      weatherLat: 40.7,
      weatherLon: -74,
      weatherLocation: 'Brooklyn',
      radarDefaultZoom: 8,
    });
    const first = await getWeatherRadar(config);
    expect(first.source).toBe('radrview');
    expect(first.locationName).toBe('Brooklyn');
    expect(first.latitude).toBe(40.7);
    expect(first.longitude).toBe(-74);
    expect(first.defaultZoom).toBe(8);
    expect(first.frames).toHaveLength(1);
    expect(first.frames[0]).toMatchObject({
      label: 'Live',
      tileUrlTemplate: '/api/weather/radar/radrview/{z}/{x}/{y}.png',
      isNowcast: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const second = await getWeatherRadar(config);
    expect(second).toBe(first);
    const refreshed = await getWeatherRadar(config, true);
    expect(refreshed).not.toBe(first);
    expect(refreshed.frames[0]?.tileUrlTemplate).toBe(
      '/api/weather/radar/radrview/{z}/{x}/{y}.png',
    );
  });

  it('maps RainViewer metadata into past and nowcast frames', async () => {
    const past = Array.from({ length: 10 }, (_, index) => ({
      time: 1766500000 + index * 600,
      path: `/v2/radar/past-${index}`,
    }));
    const nowcast = Array.from({ length: 4 }, (_, index) => ({
      time: 1766506000 + index * 600,
      path: `/v2/radar/now-${index}`,
    }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          host: 'https://tilecache.rainviewer.com',
          radar: { past, nowcast },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const config = makeConfig({
      weatherLat: 10,
      weatherLon: 20,
      radarDefaultZoom: 6,
    });
    const data = await getWeatherRadar(config);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toBe(
      'https://api.rainviewer.com/public/weather-maps.json',
    );
    expect(data.source).toBe('rainviewer');
    expect(data.error).toBeUndefined();
    expect(data.defaultZoom).toBe(6);
    expect(data.frames).toHaveLength(11);
    expect(data.frames.slice(0, 8).every((frame) => !frame.isNowcast)).toBe(true);
    expect(data.frames.slice(8).every((frame) => frame.isNowcast)).toBe(true);
    expect(data.frames[0]?.tileUrlTemplate).toBe(
      'https://tilecache.rainviewer.com/v2/radar/past-2/256/{z}/{x}/{y}/2/1_1.png',
    );
    expect(data.frames[7]?.label).toBe('Now');
    expect(data.frames[0]?.label).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/);
    expect(data.frames[10]?.tileUrlTemplate).toBe(
      'https://tilecache.rainviewer.com/v2/radar/now-2/256/{z}/{x}/{y}/2/1_1.png',
    );

    const cached = await getWeatherRadar(config);
    expect(cached).toBe(data);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await getWeatherRadar(config, true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('falls back to NEXRAD when RainViewer fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('rainviewer down'));
    const config = makeConfig({ weatherLat: 10, weatherLon: 20 });
    const data = await getWeatherRadar(config);
    expect(data.source).toBe('nexrad');
    expect(data.error).toContain('rainviewer down');
    expect(data.frames).toHaveLength(1);
    expect(data.frames[0]).toMatchObject({
      label: 'NEXRAD Live',
      tileUrlTemplate:
        'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png',
      isNowcast: false,
    });
  });

  it('falls back to NEXRAD when RainViewer returns no frames or a non-OK response', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: {} }), {
        status: 200,
      }),
    );
    const emptyConfig = makeConfig({ weatherLat: 1, weatherLon: 2 });
    const emptyData = await getWeatherRadar(emptyConfig);
    expect(emptyData.source).toBe('nexrad');
    expect(emptyData.frames[0]?.label).toBe('NEXRAD Live');

    clearRadarCache();
    fetchSpy.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    const errorData = await getWeatherRadar(makeConfig({ weatherLat: 3, weatherLon: 4 }));
    expect(errorData.source).toBe('nexrad');
    expect(errorData.error).toContain('503');
  });

  it('falls back to NEXRAD cleanly under VITEST when fetch is not mocked', async () => {
    const config = makeConfig({ radrviewUrl: '' });
    const data = await getWeatherRadar(config, true);
    expect(data.source).toBe('nexrad');
    expect(data.frames).toHaveLength(1);
  });

  it('fetchRadrviewTile fetches valid tiles and rejects invalid input', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }),
    );
    const config = makeConfig({ radrviewUrl: 'http://radar.local' });
    const tile = await fetchRadrviewTile(config, 7, 38, 48);
    expect(tile).not.toBeNull();
    expect(tile?.contentType).toBe('image/png');
    expect(tile?.buffer.byteLength).toBe(4);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toBe(
      'http://radar.local/tiles/7/38/48.png',
    );

    expect(await fetchRadrviewTile(config, -1, 0, 0)).toBeNull();
    expect(await fetchRadrviewTile(config, 1.5, 0, 0)).toBeNull();
    expect(await fetchRadrviewTile(config, 7, -2, 3)).toBeNull();
    expect(await fetchRadrviewTile(makeConfig({ radrviewUrl: '' }), 7, 1, 2)).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('fetchRadrviewTile returns null for non-OK and network errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('missing', { status: 404 }));
    const config = makeConfig({ radrviewUrl: 'http://radar.local' });
    expect(await fetchRadrviewTile(config, 5, 1, 2)).toBeNull();

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'));
    expect(await fetchRadrviewTile(config, 5, 1, 2)).toBeNull();
  });
});

describe('weather radar MRMS service', () => {
  const WORLD_HALF = 20037508.342789244;

  function makeMrmsCapabilities(times: string[]): string {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<WMS_Capabilities version="1.3.0">',
      '<Capability><Layer>',
      '<Layer queryable="1">',
      '<Name>other_radar_layer</Name>',
      '<Dimension name="time" units="ISO8601">1999-01-01T00:00:00.000Z</Dimension>',
      '</Layer>',
      '<Layer queryable="1">',
      '<Name>conus_base_reflectivity_mosaic</Name>',
      '<Title>MRMS Base Reflectivity</Title>',
      `<Dimension name="time" units="ISO8601">${times.join(',')}</Dimension>`,
      '</Layer>',
      '</Layer></Capability>',
      '</WMS_Capabilities>',
    ].join('');
  }

  function recentMrmsTimes(count: number): string[] {
    const end = Date.now() - 60_000;
    return Array.from({ length: count }, (_, index) =>
      new Date(end - (count - 1 - index) * 240_000).toISOString(),
    );
  }

  beforeEach(() => {
    clearRadarCache();
    clearMrmsTileCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearRadarCache();
    clearMrmsTileCache();
  });

  it('tileToMercatorBbox converts slippy tile coordinates to Web Mercator metres', () => {
    expect(tileToMercatorBbox(0, 0, 0)).toEqual([
      -WORLD_HALF,
      -WORLD_HALF,
      WORLD_HALF,
      WORLD_HALF,
    ]);
    const bbox = tileToMercatorBbox(1, 1, 0);
    expect(bbox[0]).toBeCloseTo(0, 6);
    expect(bbox[1]).toBeCloseTo(0, 6);
    expect(bbox[2]).toBeCloseTo(WORLD_HALF, 6);
    expect(bbox[3]).toBeCloseTo(WORLD_HALF, 6);
    const zoomed = tileToMercatorBbox(7, 38, 48);
    const span = (2 * WORLD_HALF) / 2 ** 7;
    expect(zoomed[0]).toBeCloseTo(-WORLD_HALF + 38 * span, 6);
    expect(zoomed[2]).toBeCloseTo(-WORLD_HALF + 39 * span, 6);
    expect(zoomed[1]).toBeCloseTo(WORLD_HALF - 49 * span, 6);
    expect(zoomed[3]).toBeCloseTo(WORLD_HALF - 48 * span, 6);
  });

  it('parseMrmsCapabilitiesTimes extracts timestamps from the MRMS layer only', () => {
    const xml = makeMrmsCapabilities([
      '2026-12-25T10:00:00.000Z',
      '2026-12-25T10:04:00.000Z',
      '2026-12-25T10:08:00.000Z',
    ]);
    expect(parseMrmsCapabilitiesTimes(xml)).toEqual([
      '2026-12-25T10:00:00.000Z',
      '2026-12-25T10:04:00.000Z',
      '2026-12-25T10:08:00.000Z',
    ]);
    expect(parseMrmsCapabilitiesTimes('<WMS_Capabilities></WMS_Capabilities>')).toEqual([]);
    expect(
      parseMrmsCapabilitiesTimes(
        makeMrmsCapabilities(['2026-12-25T10:00:00.000Z', 'not-a-time']),
      ),
    ).toEqual(['2026-12-25T10:00:00.000Z']);
  });

  it('builds MRMS frames from NOAA capabilities and caches the response', async () => {
    const times = recentMrmsTimes(24);
    const xml = makeMrmsCapabilities(times);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response(xml, { status: 200, headers: { 'Content-Type': 'application/xml' } })),
      );
    const config = makeConfig({
      weatherLat: 40.7128,
      weatherLon: -74.006,
      weatherLocation: 'New York',
      radarDefaultZoom: 7,
    });
    const data = await getWeatherRadar(config);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toBe(
      'https://nowcoast.noaa.gov/geoserver/weather_radar/ows?service=WMS&version=1.3.0&request=GetCapabilities',
    );
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string> | undefined)?.['User-Agent']).toBe(
      'momdashboard/1.0',
    );
    expect(data.source).toBe('mrms');
    expect(data.locationName).toBe('New York');
    expect(data.error).toBeUndefined();
    expect(data.frames).toHaveLength(10);
    expect(data.frames.every((frame) => !frame.isNowcast)).toBe(true);
    expect(data.frames[data.frames.length - 1]?.label).toBe('Now');
    expect(data.frames[data.frames.length - 1]?.tileUrlTemplate).toBe(
      `/api/weather/radar/mrms/{z}/{x}/{y}.png?time=${encodeURIComponent(times[23] ?? '')}`,
    );
    expect(data.frames[0]?.tileUrlTemplate).toContain('/api/weather/radar/mrms/{z}/{x}/{y}.png?time=');
    for (let index = 1; index < data.frames.length; index += 1) {
      expect(data.frames[index]?.time ?? 0).toBeGreaterThan(data.frames[index - 1]?.time ?? 0);
    }

    const cached = await getWeatherRadar(config);
    expect(cached).toBe(data);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await getWeatherRadar(config, true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('falls back to RainViewer when NOAA MRMS fails', async () => {
    const past = [{ time: 1766500000, path: '/v2/radar/past-0' }];
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: { past } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    const config = makeConfig({ weatherLat: 40.7, weatherLon: -74 });
    const data = await getWeatherRadar(config);
    expect(data.source).toBe('rainviewer');
    expect(data.frames).toHaveLength(1);
    expect(data.frames[0]?.label).toBe('Now');
  });

  it('falls back to RainViewer when NOAA MRMS XML has no MRMS times', async () => {
    const past = [{ time: 1766500000, path: '/v2/radar/past-0' }];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('<WMS_Capabilities></WMS_Capabilities>', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: { past } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    const config = makeConfig({ weatherLat: 40.7, weatherLon: -74 });
    const data = await getWeatherRadar(config);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toContain('nowcoast.noaa.gov');
    expect(String(fetchSpy.mock.calls[1]?.[0] ?? '')).toBe(
      'https://api.rainviewer.com/public/weather-maps.json',
    );
    expect(data.source).toBe('rainviewer');
  });

  it('skips NOAA MRMS outside CONUS and uses RainViewer', async () => {
    const past = [{ time: 1766500000, path: '/v2/radar/past-0' }];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: { past } }),
        { status: 200 },
      ),
    );
    const config = makeConfig({ weatherLat: 48.85, weatherLon: 2.35 });
    const data = await getWeatherRadar(config);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toBe(
      'https://api.rainviewer.com/public/weather-maps.json',
    );
    expect(data.source).toBe('rainviewer');
  });

  it('fetchMrmsTile fetches, caches, and builds validated WMS requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
      ),
    );
    const timeIso = '2026-12-25T10:04:00.000Z';
    const tile = await fetchMrmsTile(7, 38, 48, timeIso);
    expect(tile).not.toBeNull();
    expect(tile?.contentType).toBe('image/png');
    expect(tile?.buffer.byteLength).toBe(4);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchSpy.mock.calls[0]?.[0] ?? '');
    const [minX, minY, maxX, maxY] = tileToMercatorBbox(7, 38, 48);
    expect(requestedUrl).toContain(
      'https://nowcoast.noaa.gov/geoserver/weather_radar/ows?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap',
    );
    expect(requestedUrl).toContain('LAYERS=conus_base_reflectivity_mosaic');
    expect(requestedUrl).toContain('FORMAT=image%2Fpng');
    expect(requestedUrl).toContain('TRANSPARENT=TRUE');
    expect(requestedUrl).toContain('CRS=EPSG%3A3857');
    expect(requestedUrl).toContain('WIDTH=256&HEIGHT=256');
    expect(requestedUrl).toContain(`BBOX=${minX},${minY},${maxX},${maxY}`);
    expect(requestedUrl).toContain(`TIME=${encodeURIComponent(timeIso)}`);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string> | undefined)?.['User-Agent']).toBe(
      'momdashboard/1.0',
    );

    const cached = await fetchMrmsTile(7, 38, 48, timeIso);
    expect(cached).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const latest = await fetchMrmsTile(7, 38, 48);
    expect(latest).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1]?.[0] ?? '')).not.toContain('&TIME=');

    expect(await fetchMrmsTile(-1, 0, 0)).toBeNull();
    expect(await fetchMrmsTile(13, 0, 0)).toBeNull();
    expect(await fetchMrmsTile(1.5, 0, 0)).toBeNull();
    expect(await fetchMrmsTile(7, 128, 0)).toBeNull();
    expect(await fetchMrmsTile(7, 0, 128)).toBeNull();
    expect(await fetchMrmsTile(7, -1, 0)).toBeNull();
    expect(await fetchMrmsTile(7, 38, 48, 'not-a-timestamp')).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('fetchMrmsTile returns null for non-OK and network responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('missing', { status: 404 }));
    expect(await fetchMrmsTile(5, 1, 2)).toBeNull();
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'));
    expect(await fetchMrmsTile(5, 1, 2)).toBeNull();
  });
});

describe('sports config', () => {
  it('defaults SPORTS_DEMO_MODE to empty and accepts live/upcoming', () => {
    expect(loadConfig({}).sportsDemoMode).toBe('');
    expect(loadConfig({ SPORTS_DEMO_MODE: 'live' }).sportsDemoMode).toBe('live');
    expect(loadConfig({ SPORTS_DEMO_MODE: 'upcoming' }).sportsDemoMode).toBe('upcoming');
    expect(loadConfig({ SPORTS_DEMO_MODE: '  LIVE  ' }).sportsDemoMode).toBe('live');
    expect(loadConfig({ SPORTS_DEMO_MODE: 'other' }).sportsDemoMode).toBe('');
  });
});

function makeScoreboardFixture(options: {
  state: 'in' | 'pre' | 'post';
  date: string;
  shortDetail?: string;
  includeDolphins?: boolean;
}) {
  const dolphinsTeam = {
    id: '15',
    abbreviation: 'MIA',
    displayName: 'Miami Dolphins',
    shortDisplayName: 'Dolphins',
    name: 'Dolphins',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/mia.png',
  };
  const opponentTeam = {
    id: '2',
    abbreviation: 'BUF',
    displayName: 'Buffalo Bills',
    shortDisplayName: 'Bills',
    name: 'Bills',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/buf.png',
  };
  const competitors = options.includeDolphins === false
    ? [{ team: opponentTeam, score: '21' }, { team: { ...dolphinsTeam, id: '99', abbreviation: 'NYJ' }, score: '10' }]
    : [{ team: dolphinsTeam, score: '17' }, { team: opponentTeam, score: '14' }];
  return {
    events: [
      {
        id: '401',
        date: options.date,
        competitions: [
          {
            competitors,
            status: {
              type: {
                state: options.state,
                shortDetail: options.shortDetail ?? 'Q3 4:12',
              },
            },
          },
        ],
      },
    ],
  };
}

describe('sports service', () => {
  beforeEach(() => {
    clearSportsCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearSportsCache();
  });

  it('parses a live Dolphins game', () => {
    const nowMs = Date.parse('2026-12-25T18:00:00.000Z');
    const payload = makeScoreboardFixture({
      state: 'in',
      date: '2026-12-25T17:00:00.000Z',
      shortDetail: 'Q3 4:12',
    });
    const result = parseDolphinsFromScoreboard(payload, nowMs);
    expect(result.status).toBe('live');
    expect(result.clockDetail).toBe('Q3 4:12');
    expect(result.dolphins).toMatchObject({
      name: 'Miami Dolphins',
      shortName: 'Dolphins',
      abbreviation: 'MIA',
      score: 17,
    });
    expect(result.opponent).toMatchObject({
      name: 'Buffalo Bills',
      shortName: 'Bills',
      abbreviation: 'BUF',
      score: 14,
    });
    expect(result.lastSyncedAt).toBe('2026-12-25T18:00:00.000Z');
  });

  it('parses an upcoming game within 3 hours', () => {
    const nowMs = Date.parse('2026-12-25T18:00:00.000Z');
    const kickoff = '2026-12-25T21:00:00.000Z';
    const result = parseDolphinsFromScoreboard(
      makeScoreboardFixture({ state: 'pre', date: kickoff }),
      nowMs,
    );
    expect(result.status).toBe('upcoming');
    expect(result.kickoffIso).toBe(kickoff);
    expect(result.minutesUntil).toBe(180);
    expect(result.dolphins?.abbreviation).toBe('MIA');
  });

  it('returns none for an upcoming game more than 3 hours away', () => {
    const nowMs = Date.parse('2026-12-25T18:00:00.000Z');
    const result = parseDolphinsFromScoreboard(
      makeScoreboardFixture({ state: 'pre', date: '2026-12-25T21:01:00.000Z' }),
      nowMs,
    );
    expect(result.status).toBe('none');
  });

  it('returns none for a finished game and when no Dolphins game exists', () => {
    const nowMs = Date.parse('2026-12-25T18:00:00.000Z');
    expect(
      parseDolphinsFromScoreboard(
        makeScoreboardFixture({ state: 'post', date: '2026-12-24T18:00:00.000Z' }),
        nowMs,
      ).status,
    ).toBe('none');
    expect(
      parseDolphinsFromScoreboard(
        makeScoreboardFixture({
          state: 'in',
          date: '2026-12-25T18:00:00.000Z',
          includeDolphins: false,
        }),
        nowMs,
      ).status,
    ).toBe('none');
    expect(parseDolphinsFromScoreboard({ events: [] }, nowMs).status).toBe('none');
    expect(parseDolphinsFromScoreboard(null, nowMs).status).toBe('none');
  });

  it('returns demo payloads for live and upcoming demo modes', async () => {
    const live = await getDolphinsStatus(makeConfig({ sportsDemoMode: 'live' }));
    expect(live.status).toBe('live');
    expect(live.demoMode).toBe(true);
    expect(live.dolphins?.abbreviation).toBe('MIA');
    expect(live.opponent?.abbreviation).toBe('BUF');

    const upcoming = await getDolphinsStatus(makeConfig({ sportsDemoMode: 'upcoming' }));
    expect(upcoming.status).toBe('upcoming');
    expect(upcoming.demoMode).toBe(true);
    expect(upcoming.minutesUntil).toBeGreaterThan(0);
    expect(typeof upcoming.kickoffIso).toBe('string');
  });

  it('fetches and caches the scoreboard, and refreshes on forceRefresh', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify(
          makeScoreboardFixture({
            state: 'in',
            date: new Date().toISOString(),
            shortDetail: 'Q1 10:00',
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const config = makeConfig({ sportsDemoMode: '' });
    const first = await getDolphinsStatus(config);
    expect(first.status).toBe('live');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
    );
    const second = await getDolphinsStatus(config);
    expect(second).toBe(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await getDolphinsStatus(config, true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('returns none cleanly under VITEST when fetch is unmocked and on fetch errors', async () => {
    const config = makeConfig({ sportsDemoMode: '' });
    const unmocked = await getDolphinsStatus(config, true);
    expect(unmocked.status).toBe('none');

    clearSportsCache();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const failed = await getDolphinsStatus(config, true);
    expect(failed.status).toBe('none');
    expect(typeof failed.lastSyncedAt).toBe('string');
  });
});

describe('auth middleware helpers', () => {
  it('accepts the default admin PIN and rejects wrong candidates', () => {
    expect(verifyAdminPin('1234', '1234')).toBe(true);
    expect(verifyAdminPin('0000', '1234')).toBe(false);
    expect(verifyAdminPin('', '1234')).toBe(false);
    expect(verifyAdminPin('1234', '')).toBe(false);
  });

  it('verifies a freshly signed token and rejects tampering', () => {
    const secret = 'super-secret';
    const token = signSessionToken(secret, 60000);
    expect(token.split('.')).toHaveLength(3);
    expect(verifySessionToken(token, secret)).toBe(true);

    const parts = token.split('.');
    const tamperedSignature = `${parts[0]}.${parts[1]}.AAAA${parts[2]?.slice(4)}`;
    expect(verifySessionToken(tamperedSignature, secret)).toBe(false);
    expect(verifySessionToken(token, 'other-secret')).toBe(false);
    expect(verifySessionToken(undefined, secret)).toBe(false);
    expect(verifySessionToken('', secret)).toBe(false);
    expect(verifySessionToken('admin.notanumber.sig', secret)).toBe(false);
    expect(verifySessionToken(`other.${parts[1]}.${parts[2]}`, secret)).toBe(false);
  });

  it('rejects expired and malformed tokens', () => {
    const secret = 'super-secret';
    const expiresAt = Date.now() - 5000;
    const payload = `admin.${expiresAt}`;
    const signature = createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
    const expired = `${payload}.${signature}`;
    expect(verifySessionToken(expired, secret)).toBe(false);
    expect(verifySessionToken('admin.123', secret)).toBe(false);
    expect(verifySessionToken('admin.9999999999999.sig', secret)).toBe(false);
  });
});

describe('parseIcsEvents', () => {
  const account: GoogleAccountConfig = {
    id: 'google-1',
    label: 'Family',
    color: '#04b488',
    enabledByDefault: true,
    calendarId: 'primary',
  };

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:event-all-day@example.com',
    'SUMMARY:Grandma\\, Birthday',
    'DTSTART;VALUE=DATE:20261225',
    'LOCATION:Home',
    'DESCRIPTION:Party at noon\\nBring cake',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:event-timed@example.com',
    'SUMMARY:Family picnic in the',
    ' garden',
    'DTSTART:20261226T093000Z',
    'DTEND:20261226T103000Z',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:event-cancelled@example.com',
    'SUMMARY:Cancelled event',
    'STATUS:CANCELLED',
    'DTSTART:20261227T120000Z',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'SUMMARY:No end date',
    'DTSTART:20261224T150000Z',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  it('parses folded lines, all-day events, timed events and metadata', () => {
    const events = parseIcsEvents(ics, account);
    expect(events).toHaveLength(3);
    expect(events.map((event) => event.title)).toEqual([
      'No end date',
      'Grandma, Birthday',
      'Family picnic in thegarden',
    ]);

    const allDay = events.find((event) => event.id === 'google-1:event-all-day@example.com');
    expect(allDay).toMatchObject({
      accountId: 'google-1',
      accountLabel: 'Family',
      color: '#04b488',
      title: 'Grandma, Birthday',
      start: '2026-12-25',
      end: '2026-12-26',
      allDay: true,
      location: 'Home',
      description: 'Party at noon\nBring cake',
    });

    const timed = events.find((event) => event.id === 'google-1:event-timed@example.com');
    expect(timed).toMatchObject({
      title: 'Family picnic in thegarden',
      start: '2026-12-26T09:30:00.000Z',
      end: '2026-12-26T10:30:00.000Z',
      allDay: false,
    });

    const noEnd = events.find((event) => event.title === 'No end date');
    expect(noEnd).toMatchObject({
      start: '2026-12-24T15:00:00.000Z',
      end: '2026-12-24T16:00:00.000Z',
      allDay: false,
    });
  });

  it('returns an empty list for blank or invalid input', () => {
    expect(parseIcsEvents('', account)).toEqual([]);
    expect(parseIcsEvents('   ', account)).toEqual([]);
    expect(parseIcsEvents('BEGIN:VCALENDAR\r\nEND:VCALENDAR', account)).toEqual([]);
  });
});

describe('getCalendarData demo fallback', () => {
  it('returns demo mode with accounts including Mealie meals and events when no accounts are configured', async () => {
    const config = makeConfig({ googleAccounts: [] });
    const data = await getCalendarData(config, true);
    expect(data.demoMode).toBe(true);
    expect(data.accounts).toHaveLength(3);
    expect(data.accounts.map((account) => account.id)).toEqual([
      'demo-family',
      'demo-work',
      'mealie-meals',
    ]);
    expect(data.accounts.every((account) => account.sourceType === 'demo')).toBe(true);
    expect(data.events.length).toBeGreaterThan(0);
    expect(typeof data.lastSyncedAt).toBe('string');
  });

  it('includes a 3-day all-day demo event', async () => {
    const config = makeConfig({ googleAccounts: [] });
    const data = await getCalendarData(config, true);
    const trip = data.events.find((event) => event.title === 'Winter Family Trip');
    expect(trip).toBeTruthy();
    expect(trip?.allDay).toBe(true);
    expect(trip?.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(trip?.end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const spanMs =
      Date.parse(`${trip?.end ?? ''}T00:00:00Z`) - Date.parse(`${trip?.start ?? ''}T00:00:00Z`);
    expect(spanMs).toBe(3 * 24 * 60 * 60 * 1000);
  });
});

describe('multi-day calendar events', () => {
  const config = makeConfig({ googleAccounts: [], mealieUrl: '', mealieApiToken: '' });

  beforeEach(() => {
    resetKioskStore();
    clearCalendarCache();
  });

  afterEach(() => {
    resetKioskStore();
    clearCalendarCache();
  });

  it('creates multi-day all-day and timed events', async () => {
    const allDay = await createCalendarEvent(config, {
      title: 'Beach Trip',
      date: '2026-12-26',
      endDate: '2026-12-28',
      allDay: true,
    });
    expect(allDay.start).toBe('2026-12-26');
    expect(allDay.end).toBe('2026-12-29');
    expect(allDay.allDay).toBe(true);

    const timed = await createCalendarEvent(config, {
      title: 'Conference',
      date: '2026-12-26',
      endDate: '2026-12-27',
      allDay: false,
      startTime: '09:00',
      endTime: '17:00',
    });
    expect(timed.start).toBe('2026-12-26T09:00:00');
    expect(timed.end).toBe('2026-12-27T17:00:00');
    expect(timed.allDay).toBe(false);
  });

  it('clamps endDate before date and rejects invalid endDate', async () => {
    const clamped = await createCalendarEvent(config, {
      title: 'Clamped',
      date: '2026-12-28',
      endDate: '2026-12-20',
      allDay: true,
    });
    expect(clamped.start).toBe('2026-12-28');
    expect(clamped.end).toBe('2026-12-29');

    await expect(
      createCalendarEvent(config, {
        title: 'Bad End',
        date: '2026-12-28',
        endDate: '2026-13-40',
        allDay: true,
      }),
    ).rejects.toThrow(/endDate/);
  });

  it('preserves multi-day span when moving a local event without endDate', async () => {
    const allDay = await createCalendarEvent(config, {
      title: 'Beach Trip',
      date: '2026-12-26',
      endDate: '2026-12-28',
      allDay: true,
    });
    const movedAllDay = await updateCalendarEvent(config, allDay.id, {
      date: '2027-01-05',
    });
    expect(movedAllDay?.start).toBe('2027-01-05');
    expect(movedAllDay?.end).toBe('2027-01-08');

    const timed = await createCalendarEvent(config, {
      title: 'Conference',
      date: '2026-12-26',
      endDate: '2026-12-27',
      allDay: false,
      startTime: '09:00',
      endTime: '17:00',
    });
    const movedTimed = await updateCalendarEvent(config, timed.id, {
      date: '2027-01-05',
    });
    expect(movedTimed?.start).toBe('2027-01-05T09:00:00');
    expect(movedTimed?.end).toBe('2027-01-06T17:00:00');
  });

  it('updates span cleanly when endDate is explicitly edited', async () => {
    const created = await createCalendarEvent(config, {
      title: 'Beach Trip',
      date: '2026-12-26',
      endDate: '2026-12-28',
      allDay: true,
    });
    expect(created.end).toBe('2026-12-29');

    const extended = await updateCalendarEvent(config, created.id, {
      endDate: '2026-12-30',
    });
    expect(extended?.start).toBe('2026-12-26');
    expect(extended?.end).toBe('2026-12-31');

    const shortened = await updateCalendarEvent(config, created.id, {
      endDate: '2026-12-26',
    });
    expect(shortened?.start).toBe('2026-12-26');
    expect(shortened?.end).toBe('2026-12-27');

    const movedAfterShorten = await updateCalendarEvent(config, created.id, {
      date: '2027-02-01',
    });
    expect(movedAfterShorten?.start).toBe('2027-02-01');
    expect(movedAfterShorten?.end).toBe('2027-02-02');
  });

  it('preserves multi-day span for demo event overrides', async () => {
    const first = await updateCalendarEvent(config, 'demo-family-dinner', {
      date: '2026-12-28',
      endDate: '2026-12-29',
      allDay: true,
    });
    expect(first?.start).toBe('2026-12-28');
    expect(first?.end).toBe('2026-12-30');

    const moved = await updateCalendarEvent(config, 'demo-family-dinner', {
      date: '2027-01-02',
    });
    expect(moved?.start).toBe('2027-01-02');
    expect(moved?.end).toBe('2027-01-04');
  });
});

describe('Mealie demo fallback', () => {
  it('returns configured: false and demoMode: true with 6 recipes and 4 meal plan items', async () => {
    const config = makeConfig({ mealieUrl: '', mealieApiToken: '' });
    const dashboard = await getMealieDashboard(config);
    expect(dashboard.configured).toBe(false);
    expect(dashboard.demoMode).toBe(true);
    expect(dashboard.mealieUrl).toBeNull();
    expect(dashboard.recipes).toHaveLength(6);
    expect(dashboard.mealPlan).toHaveLength(4);
  });

  it('narrows demo recipes by search query', async () => {
    const config = makeConfig({ mealieUrl: '', mealieApiToken: '' });
    const tacos = await getMealieDashboard(config, 'tacos');
    expect(tacos.recipes.map((recipe) => recipe.name)).toEqual(['Sheet-Pan Veggie Tacos']);
    const breakfast = await getMealieDashboard(config, 'breakfast');
    expect(breakfast.recipes.map((recipe) => recipe.name)).toEqual(['Blueberry Oat Pancakes']);
    const none = await getMealieDashboard(config, 'zzzz-no-match');
    expect(none.recipes).toHaveLength(0);
  });

  it('returns ingredients and instructions for demo recipe detail lookups', async () => {
    const config = makeConfig({ mealieUrl: '', mealieApiToken: '' });
    const bySlug = await getMealieRecipeDetail(config, 'creamy-garlic-chicken');
    expect(bySlug).not.toBeNull();
    expect(bySlug?.name).toBe('Creamy Garlic Chicken');
    expect(bySlug?.ingredients).toHaveLength(8);
    expect(bySlug?.instructions).toHaveLength(5);
    expect(bySlug?.ingredients[0]?.display).toBe('4 boneless, skinless chicken breasts');

    const byId = await getMealieRecipeDetail(config, 'demo-one-pot-lemon-pasta');
    expect(byId?.name).toBe('One-Pot Lemon Pasta');
    expect(byId?.instructions.length).toBe(5);

    expect(await getMealieRecipeDetail(config, 'does-not-exist')).toBeNull();
    expect(await getMealieRecipeDetail(config, '   ')).toBeNull();
  });
});

describe('news service', () => {
  const foxSource: NewsSource = {
    id: 'fox',
    name: 'Fox News',
    url: 'https://feeds.feedburner.com/foxnews/latest',
    enabled: true,
    builtIn: true,
  };

  beforeEach(() => {
    resetKioskStore();
    clearNewsCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetKioskStore();
    clearNewsCache();
  });

  it('parses RSS 2.0 items with CDATA, entities, images and dates', () => {
    const longDescription = `<p>${'Long summary sentence. '.repeat(20)}</p>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>Fox News</title>
  <item>
    <title><![CDATA[Stocks &amp; bonds <b>rally</b>]]></title>
    <link>https://example.com/story?a=1&amp;b=2</link>
    <description><![CDATA[<p>Hello&nbsp;<strong>world</strong> &#39;today&#39; &quot;ok&quot;</p>]]></description>
    <pubDate>Tue, 24 Dec 2026 15:30:00 GMT</pubDate>
    <media:thumbnail url="https://cdn.example.com/thumb.jpg" />
  </item>
  <item>
    <title>Second story</title>
    <link><![CDATA[https://example.com/story-2]]></link>
    <content:encoded><![CDATA[<p>${longDescription}</p>]]></content:encoded>
    <dc:date>2026-12-24T12:00:00Z</dc:date>
    <enclosure url="https://cdn.example.com/enclosure.jpg" type="image/jpeg" length="1234" />
  </item>
</channel>
</rss>`;
    const articles = parseRssXml(xml, foxSource);
    expect(articles).toHaveLength(2);
    expect(articles[0]).toMatchObject({
      sourceId: 'fox',
      sourceName: 'Fox News',
      title: 'Stocks & bonds rally',
      summary: "Hello world 'today' \"ok\"",
      link: 'https://example.com/story?a=1&b=2',
      publishedAt: '2026-12-24T15:30:00.000Z',
      imageUrl: 'https://cdn.example.com/thumb.jpg',
    });
    expect(articles[0]?.id).toMatch(/^fox:/);
    expect(articles[1]?.link).toBe('https://example.com/story-2');
    expect(articles[1]?.publishedAt).toBe('2026-12-24T12:00:00.000Z');
    expect(articles[1]?.imageUrl).toBe('https://cdn.example.com/enclosure.jpg');
    expect((articles[1]?.summary.length ?? 0)).toBeLessThanOrEqual(260);
    expect(articles[1]?.summary.endsWith('...')).toBe(true);
  });

  it('parses Atom entries with alternate links, summaries and media content', () => {
    const atomSource: NewsSource = {
      id: 'axios',
      name: 'Axios',
      url: 'https://api.axios.com/feed/top/',
      enabled: true,
      builtIn: true,
    };
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Axios</title>
  <entry>
    <title>Atom headline</title>
    <link rel="self" href="https://api.axios.com/feed/top/" />
    <link rel="alternate" type="text/html" href="https://www.axios.com/story" />
    <summary>Atom summary &amp; more</summary>
    <updated>2026-12-25T08:00:00Z</updated>
    <media:content url="https://cdn.example.org/pic.jpg" />
  </entry>
</feed>`;
    const articles = parseRssXml(xml, atomSource);
    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      sourceId: 'axios',
      sourceName: 'Axios',
      title: 'Atom headline',
      summary: 'Atom summary & more',
      link: 'https://www.axios.com/story',
      publishedAt: '2026-12-25T08:00:00.000Z',
      imageUrl: 'https://cdn.example.org/pic.jpg',
    });
  });

  it('toggles built-in news sources and persists the flag', () => {
    expect(getNewsSources().find((source) => source.id === 'fox')?.enabled).toBe(true);
    const toggled = toggleNewsSource('fox');
    expect(toggled?.enabled).toBe(false);
    expect(getNewsSources().find((source) => source.id === 'fox')?.enabled).toBe(false);
    const toggledBack = toggleNewsSource('fox');
    expect(toggledBack?.enabled).toBe(true);
    expect(toggleNewsSource('does-not-exist')).toBeNull();
  });

  it('adds and deletes custom news sources', () => {
    const source = addCustomNewsSource('My Local Feed', 'https://example.com/rss.xml');
    expect(source).toMatchObject({
      name: 'My Local Feed',
      url: 'https://example.com/rss.xml',
      enabled: true,
      builtIn: false,
    });
    expect(source.id).toMatch(/^custom-/);
    expect(getNewsSources().some((item) => item.id === source.id)).toBe(true);

    const duplicate = addCustomNewsSource('My Local Feed', 'https://example.com/other.xml');
    expect(duplicate.id).not.toBe(source.id);

    expect(deleteNewsSource(source.id)).toBe(true);
    expect(getNewsSources().some((item) => item.id === source.id)).toBe(false);
    expect(deleteNewsSource('fox')).toBe(false);
    expect(deleteNewsSource('missing')).toBe(false);
  });

  it('returns realistic demo articles for enabled sources under VITEST without mocked fetch', async () => {
    const feed = await getNewsFeed(true);
    expect(feed.sources).toHaveLength(5);
    expect(feed.articles.length).toBeGreaterThan(0);
    expect(feed.error).toBeUndefined();
    expect(new Set(feed.articles.map((article) => article.sourceId))).toEqual(
      new Set(['fox', 'axios']),
    );
    for (let index = 1; index < feed.articles.length; index += 1) {
      expect(Date.parse(feed.articles[index - 1]?.publishedAt ?? '')).toBeGreaterThanOrEqual(
        Date.parse(feed.articles[index]?.publishedAt ?? ''),
      );
    }
  });

  it('fetches enabled sources, caches per source, and reports failures non-fatally', async () => {
    const rss = (sourceTitle: string, sourceId: string) => `<?xml version="1.0"?>
<rss version="2.0"><channel><title>${sourceTitle}</title>
  <item>
    <title>${sourceTitle} headline</title>
    <link>https://example.com/${sourceId}/1</link>
    <description>Summary for ${sourceTitle}</description>
    <pubDate>Thu, 25 Dec 2026 10:00:00 GMT</pubDate>
  </item>
</channel></rss>`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('axios')) {
        return Promise.resolve(new Response(rss('Axios', 'axios'), { status: 200 }));
      }
      return Promise.resolve(new Response(rss('Fox News', 'fox'), { status: 200 }));
    });

    const first = await getNewsFeed(true);
    expect(first.error).toBeUndefined();
    expect(first.articles).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string> | undefined)?.['User-Agent']).toBe(
      'momdashboard/1.0',
    );
    expect(first.articles.map((article) => article.sourceName).sort()).toEqual(
      ['Axios', 'Fox News'].sort(),
    );

    const cached = await getNewsFeed();
    expect(cached.articles).toHaveLength(2);
    expect(cached.error).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    fetchSpy.mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('axios')) {
        return Promise.resolve(new Response('nope', { status: 503 }));
      }
      return Promise.resolve(new Response(rss('Fox News', 'fox'), { status: 200 }));
    });
    const partial = await getNewsFeed(true);
    expect(partial.articles).toHaveLength(1);
    expect(partial.articles[0]?.sourceName).toBe('Fox News');
    expect(partial.error).toContain('Axios');
    expect(partial.error).toContain('503');
  });
});

describe('shared RSS recipe parsing', () => {
  it('extracts categories with case-insensitive dedupe and content:encoded img fallback', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <item>
    <title>Sheet-Pan Lemon Chicken</title>
    <link>https://example.com/chicken</link>
    <description>Simple weeknight chicken.</description>
    <content:encoded><![CDATA[
      <p>Body copy</p>
      <img src="https://feeds.feedburner.com/~r/smittenkitchen/~4/abc" width="1" height="1" />
      <img src="https://cdn.example.com/chicken.jpg?w=600&amp;h=400" alt="Chicken" />
    ]]></content:encoded>
    <pubDate>Thu, 25 Dec 2026 10:00:00 GMT</pubDate>
    <category><![CDATA[Dinner]]></category>
    <category>dinner</category>
    <category>Pasta</category>
    <category term="Quick" />
    <category>Chicken</category>
  </item>
</channel>
</rss>`;
    const items = parseRssFeedItems(xml, 'smitten-kitchen');
    expect(items).toHaveLength(1);
    expect(items[0]?.categories).toEqual(['Dinner', 'Pasta', 'Quick', 'Chicken']);
    expect(items[0]?.imageUrl).toBe('https://cdn.example.com/chicken.jpg?w=600&h=400');

    const articles = parseRssXml(xml, {
      id: 'smitten-kitchen',
      name: 'Smitten Kitchen',
      url: 'https://feeds.feedburner.com/smittenkitchen',
      enabled: true,
      builtIn: true,
    });
    expect(articles[0]).toMatchObject({
      title: 'Sheet-Pan Lemon Chicken',
      summary: 'Simple weeknight chicken.',
      link: 'https://example.com/chicken',
      imageUrl: 'https://cdn.example.com/chicken.jpg?w=600&h=400',
    });
  });

  it('decodes category entities, caps at 8 categories, and skips empty img src', () => {
    const extraCategories = Array.from(
      { length: 10 },
      (_, index) => `<category>Tag ${index + 1}</category>`,
    ).join('');
    const xml = `<rss><channel><item>
      <title>Cozy Soup</title>
      <link>https://example.com/soup</link>
      <summary><![CDATA[<img src="" /><img src="https://cdn.example.com/soup.png" />]]></summary>
      <category>Food &amp; Drink</category>
      <category><![CDATA[food & drink]]></category>
      ${extraCategories}
    </item></channel></rss>`;
    const items = parseRssFeedItems(xml, 'source');
    expect(items[0]?.categories).toHaveLength(8);
    expect(items[0]?.categories[0]).toBe('Food & Drink');
    expect(
      items[0]?.categories.filter((category) => category.toLowerCase() === 'food & drink'),
    ).toHaveLength(1);
    expect(items[0]?.imageUrl).toBe('https://cdn.example.com/soup.png');
  });
});

describe('recipe feed service', () => {
  beforeEach(() => {
    resetKioskStore();
    clearRecipeFeedCache();
    resetRecipeDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetKioskStore();
    clearRecipeFeedCache();
    resetRecipeDb();
  });

  it('exports the expected DEFAULT_RECIPE_SOURCES built-ins', () => {
    expect(DEFAULT_RECIPE_SOURCES).toEqual([
      {
        id: 'smitten-kitchen',
        name: 'Smitten Kitchen',
        url: 'https://feeds.feedburner.com/smittenkitchen',
        enabled: true,
        builtIn: true,
      },
      {
        id: 'skinnytaste',
        name: 'Skinnytaste',
        url: 'https://www.skinnytaste.com/feed/',
        enabled: true,
        builtIn: true,
      },
      {
        id: 'half-baked-harvest',
        name: 'Half Baked Harvest',
        url: 'https://www.halfbakedharvest.com/feed/',
        enabled: true,
        builtIn: true,
      },
      {
        id: 'budget-bytes',
        name: 'Budget Bytes',
        url: 'https://www.budgetbytes.com/feed/',
        enabled: false,
        builtIn: true,
      },
      {
        id: 'minimalist-baker',
        name: 'Minimalist Baker',
        url: 'https://minimalistbaker.com/feed/',
        enabled: false,
        builtIn: true,
      },
    ]);
    expect(getRecipeSources()).toHaveLength(5);
    expect(getRecipeSources().filter((source) => source.enabled).map((source) => source.id)).toEqual(
      ['smitten-kitchen', 'skinnytaste', 'half-baked-harvest'],
    );
  });

  it('toggles, adds, and deletes recipe sources', () => {
    expect(getRecipeSources().find((source) => source.id === 'smitten-kitchen')?.enabled).toBe(
      true,
    );
    const toggled = toggleRecipeSource('smitten-kitchen');
    expect(toggled?.enabled).toBe(false);
    expect(getRecipeSources().find((source) => source.id === 'smitten-kitchen')?.enabled).toBe(
      false,
    );
    expect(toggleRecipeSource('does-not-exist')).toBeNull();

    const custom = addCustomRecipeSource('My Recipes', 'https://example.com/recipes/feed/');
    expect(custom).toMatchObject({
      name: 'My Recipes',
      url: 'https://example.com/recipes/feed/',
      enabled: true,
      builtIn: false,
    });
    expect(custom.id).toMatch(/^custom-/);
    expect(getRecipeSources().some((source) => source.id === custom.id)).toBe(true);

    expect(deleteRecipeSource(custom.id)).toBe(true);
    expect(getRecipeSources().some((source) => source.id === custom.id)).toBe(false);
    expect(deleteRecipeSource('smitten-kitchen')).toBe(false);
    expect(deleteRecipeSource('missing')).toBe(false);
    expect(() => addCustomRecipeSource('Bad', 'ftp://example.com/feed')).toThrow();
  });

  it('returns deterministic demo recipe items across enabled sources under VITEST', async () => {
    const feed = await getRecipeFeed(true);
    expect(feed.sources).toHaveLength(5);
    expect(feed.error).toBeUndefined();
    expect(new Set(feed.items.map((item) => item.sourceId))).toEqual(
      new Set(['smitten-kitchen', 'skinnytaste', 'half-baked-harvest']),
    );
    for (const sourceId of ['smitten-kitchen', 'skinnytaste', 'half-baked-harvest']) {
      const count = feed.items.filter((item) => item.sourceId === sourceId).length;
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(3);
    }
    const categories = new Set(feed.items.flatMap((item) => item.categories));
    for (const expected of ['Dinner', 'Pasta', 'Chicken', 'Healthy', 'Quick', 'Baking']) {
      expect(categories.has(expected)).toBe(true);
    }
    for (let index = 1; index < feed.items.length; index += 1) {
      expect(Date.parse(feed.items[index - 1]?.publishedAt ?? '')).toBeGreaterThanOrEqual(
        Date.parse(feed.items[index]?.publishedAt ?? ''),
      );
    }
    const again = await getRecipeFeed(true);
    expect(again.items.map((item) => item.title)).toEqual(feed.items.map((item) => item.title));
  });

  it('fetches live feeds, parses images/categories, caches, and reports partial failures', async () => {
    const rss = (name: string, sourceId: string, published: string) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>${name}</title>
  <item>
    <title>${name} Pasta</title>
    <link>https://example.com/${sourceId}/pasta</link>
    <description>Summary for ${name}</description>
    <content:encoded><![CDATA[<img src="https://cdn.example.com/${sourceId}.jpg" />]]></content:encoded>
    <pubDate>${published}</pubDate>
    <category>Dinner</category>
    <category>Pasta</category>
  </item>
</channel></rss>`;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('smittenkitchen')) {
        return Promise.resolve(
          new Response(rss('Smitten Kitchen', 'smitten-kitchen', 'Thu, 25 Dec 2026 10:00:00 GMT'), {
            status: 200,
          }),
        );
      }
      if (url.includes('skinnytaste')) {
        return Promise.resolve(
          new Response(rss('Skinnytaste', 'skinnytaste', 'Thu, 25 Dec 2026 11:00:00 GMT'), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(
        new Response(
          rss('Half Baked Harvest', 'half-baked-harvest', 'Thu, 25 Dec 2026 09:00:00 GMT'),
          { status: 200 },
        ),
      );
    });

    const first = await getRecipeFeed(true);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(first.error).toBeUndefined();
    expect(first.items).toHaveLength(3);
    expect(first.items.map((item) => item.sourceName)).toEqual([
      'Skinnytaste',
      'Smitten Kitchen',
      'Half Baked Harvest',
    ]);
    for (const item of first.items) {
      expect(item.categories).toEqual(['Dinner', 'Pasta']);
      expect(item.imageUrl).toBe(`https://cdn.example.com/${item.sourceId}.jpg`);
    }
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string> | undefined)?.['User-Agent']).toBe(
      'momdashboard/1.0',
    );

    const cached = await getRecipeFeed();
    expect(cached.items).toHaveLength(3);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    await getRecipeFeed(true);
    expect(fetchSpy).toHaveBeenCalledTimes(6);

    fetchSpy.mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('skinnytaste')) {
        return Promise.resolve(new Response('nope', { status: 503 }));
      }
      if (url.includes('smittenkitchen')) {
        return Promise.resolve(
          new Response(rss('Smitten Kitchen', 'smitten-kitchen', 'Thu, 25 Dec 2026 10:00:00 GMT'), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(
        new Response(
          rss('Half Baked Harvest', 'half-baked-harvest', 'Thu, 25 Dec 2026 09:00:00 GMT'),
          { status: 200 },
        ),
      );
    });
    const partial = await getRecipeFeed(true);
    expect(partial.items).toHaveLength(3);
    expect(partial.totalArchived).toBe(3);
    expect(partial.error).toContain('Skinnytaste');
    expect(partial.error).toContain('503');

    resetRecipeDb();
    const afterReset = await getRecipeFeed(true);
    expect(afterReset.items).toHaveLength(2);
    expect(afterReset.totalArchived).toBe(2);
    expect(afterReset.items.map((item) => item.sourceName)).toEqual([
      'Smitten Kitchen',
      'Half Baked Harvest',
    ]);
    expect(afterReset.error).toContain('Skinnytaste');
    expect(afterReset.error).toContain('503');
  });
});

describe('recipe discovery SQLite archive', () => {
  beforeEach(() => {
    resetRecipeDb();
  });

  afterEach(() => {
    resetRecipeDb();
  });

  const feedItem = (overrides: Partial<RecipeFeedItem> & { link: string }): RecipeFeedItem => ({
    id: `item:${overrides.link}`,
    sourceId: 'smitten-kitchen',
    sourceName: 'Smitten Kitchen',
    title: 'Lemon Chicken',
    summary: 'Bright and herby.',
    publishedAt: '2026-12-25T10:00:00.000Z',
    imageUrl: null,
    categories: ['Dinner'],
    ...overrides,
  });

  it('dedupes upserts by link, preserves scraped fields, and searches FTS5 safely', () => {
    const chicken = feedItem({
      link: 'https://example.com/lemon-chicken',
      title: 'Lemon Chicken',
      categories: ['Dinner', 'Chicken'],
      publishedAt: '2026-12-25T12:00:00.000Z',
    });
    const pasta = feedItem({
      link: 'https://example.com/tomato-pasta',
      id: 'item:tomato-pasta',
      sourceId: 'skinnytaste',
      sourceName: 'Skinnytaste',
      title: 'Tomato Pasta',
      categories: ['Dinner', 'Pasta'],
      publishedAt: '2026-12-25T11:00:00.000Z',
    });

    expect(upsertRecipeFeedItems([chicken, pasta])).toBe(2);
    expect(upsertRecipeFeedItems([{ ...chicken, title: 'Lemon Chicken Updated' }])).toBe(0);

    const detail: MealieRecipeDetail = {
      id: 'preview-1',
      slug: 'lemon-chicken',
      name: 'Lemon Chicken Updated',
      description: 'Bright and herby.',
      imageUrl: 'https://cdn.example.com/lemon.jpg',
      tags: ['Weeknight', 'Smitten Kitchen'],
      categories: ['Dinner', 'Chicken'],
      ingredients: [{ display: '1 cup grated parmesan' }, { display: '4 chicken thighs' }],
      instructions: [{ id: 'step-1', text: 'Roast until golden.' }],
      prepTime: '10 min',
      totalTime: '35 min',
      recipeYield: '4 servings',
      orgUrl: chicken.link,
    };
    saveScrapedRecipeDetail(chicken.link, detail);

    expect(upsertRecipeFeedItems([{ ...chicken, title: 'Lemon Chicken Final', imageUrl: 'https://cdn.example.com/rss.jpg' }])).toBe(0);

    const stored = getStoredRecipeDetailByUrl(chicken.link, 7 * 24 * 60 * 60 * 1000);
    expect(stored).toMatchObject({
      name: 'Lemon Chicken Final',
      prepTime: '10 min',
      totalTime: '35 min',
      recipeYield: '4 servings',
      orgUrl: chicken.link,
    });
    expect(stored?.ingredients.map((item) => item.display)).toEqual([
      '1 cup grated parmesan',
      '4 chicken thighs',
    ]);
    expect(stored?.instructions.map((item) => item.text)).toEqual(['Roast until golden.']);
    expect(getStoredRecipeDetailByUrl(chicken.link, 0)).toBeNull();

    const all = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
    });
    expect(all.totalArchived).toBe(2);
    expect(all.items.map((item) => item.link)).toEqual([chicken.link, pasta.link]);
    const chickenItem = all.items.find((item) => item.link === chicken.link);
    expect(chickenItem?.imageUrl).toBe('https://cdn.example.com/rss.jpg');
    expect(chickenItem?.categories).toEqual(['Dinner', 'Chicken', 'Weeknight', 'Smitten Kitchen']);

    const byTitle = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
      query: 'chicken & lemon!',
    });
    expect(byTitle.items.map((item) => item.link)).toEqual([chicken.link]);

    const byIngredient = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
      query: 'parmesan',
    });
    expect(byIngredient.items.map((item) => item.link)).toEqual([chicken.link]);

    const punctuationOnly = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
      query: '&&&',
    });
    expect(punctuationOnly.items).toHaveLength(0);
    expect(punctuationOnly.totalArchived).toBe(2);

    const byTag = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
      tags: ['pasta'],
    });
    expect(byTag.items.map((item) => item.link)).toEqual([pasta.link]);
    expect(byTag.totalArchived).toBe(2);

    const bySource = queryRecipeFeedItems({
      sourceIds: ['smitten-kitchen', 'skinnytaste'],
      sourceId: 'skinnytaste',
      limit: 1,
    });
    expect(bySource.items.map((item) => item.link)).toEqual([pasta.link]);
    expect(bySource.totalArchived).toBe(2);
  });
});

describe('Express HTTP integration', () => {
  let server: Server;
  let baseUrl: string;
  let cookieValue = '';

  beforeAll(async () => {
    const app = createApp(makeConfig({ googleAccounts: [] }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('GET /api/health returns 200 ok', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      status: string;
      system: { nodeVersion: string; uptimeSeconds: number };
    };
    expect(body.ok).toBe(true);
    expect(body.status).toBe('ok');
    expect(typeof body.system.uptimeSeconds).toBe('number');
  });

  it('GET /api/calendar returns accounts and events', async () => {
    const response = await fetch(`${baseUrl}/api/calendar`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      accounts: unknown[];
      events: unknown[];
      demoMode: boolean;
    };
    expect(body.demoMode).toBe(true);
    expect(body.accounts).toHaveLength(3);
    expect(body.events.length).toBeGreaterThan(0);
  });

  it('GET /api/mealie/dashboard returns recipes and meal plan', async () => {
    const response = await fetch(`${baseUrl}/api/mealie/dashboard`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      configured: boolean;
      demoMode: boolean;
      mealieUrl: string | null;
      recipes: unknown[];
      mealPlan: unknown[];
    };
    expect(body.configured).toBe(false);
    expect(body.demoMode).toBe(true);
    expect(body.mealieUrl).toBeNull();
    expect(body.recipes).toHaveLength(6);
    expect(body.mealPlan).toHaveLength(4);
  });

  it('GET /api/weather returns the weather response shape', async () => {
    const response = await fetch(`${baseUrl}/api/weather`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as WeatherResponse;
    expect(typeof body.locationName).toBe('string');
    expect(['F', 'C']).toContain(body.unit);
    expect(typeof body.demoMode).toBe('boolean');
    expect(typeof body.lastSyncedAt).toBe('string');
    expect(body.current.windUnit).toBe('mph');
    expect(typeof body.current.temperature).toBe('number');
    expect(typeof body.current.feelsLike).toBe('number');
    expect(typeof body.current.conditionLabel).toBe('string');
    expect(typeof body.current.humidity).toBe('number');
    expect(typeof body.current.windSpeed).toBe('number');
    expect(typeof body.current.uvIndex).toBe('number');
    expect(typeof body.current.precipitationProbability).toBe('number');
    expect(typeof body.current.pressureHpa).toBe('number');
    expect(typeof body.current.sunrise).toBe('string');
    expect(typeof body.current.sunset).toBe('string');
    expect(body.hourly).toHaveLength(10);
    expect(body.daily).toHaveLength(7);
    expect(body.hourly[0]?.label).toBe('Now');
    expect(body.daily[0]?.dayLabel).toBe('Today');
  });

  it('GET /api/weather?refresh=1 returns 200', async () => {
    const response = await fetch(`${baseUrl}/api/weather?refresh=1`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as WeatherResponse;
    expect(body.hourly).toHaveLength(10);
    expect(body.daily).toHaveLength(7);
  });

  it('GET /api/weather/radar returns the radar response shape', async () => {
    const response = await fetch(`${baseUrl}/api/weather/radar`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as WeatherRadarResponse;
    expect(['radrview', 'mrms', 'rainviewer', 'nexrad']).toContain(body.source);
    expect(typeof body.locationName).toBe('string');
    expect(typeof body.latitude).toBe('number');
    expect(typeof body.longitude).toBe('number');
    expect(typeof body.defaultZoom).toBe('number');
    expect(typeof body.lastSyncedAt).toBe('string');
    expect(body.frames.length).toBeGreaterThan(0);
    for (const frame of body.frames) {
      expect(typeof frame.time).toBe('number');
      expect(typeof frame.label).toBe('string');
      expect(typeof frame.tileUrlTemplate).toBe('string');
      expect(typeof frame.isNowcast).toBe('boolean');
    }
  });

  it('GET /api/weather/radar/radrview/:z/:x/:y.png returns 404 when not configured', async () => {
    const response = await fetch(`${baseUrl}/api/weather/radar/radrview/7/38/48.png`);
    expect(response.status).toBe(404);
  });

  it('GET /api/weather/radar/mrms/:z/:x/:y.png proxies a cached PNG tile', async () => {
    clearMrmsTileCache();
    const realFetch = globalThis.fetch.bind(globalThis);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://nowcoast.noaa.gov/')) {
        return Promise.resolve(
          new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          }),
        );
      }
      return realFetch(input, init);
    });
    try {
      const response = await fetch(`${baseUrl}/api/weather/radar/mrms/7/38/48.png`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toBe('public, max-age=300');
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(Array.from(bytes)).toEqual([137, 80, 78, 71]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      const cachedResponse = await fetch(`${baseUrl}/api/weather/radar/mrms/7/38/48.png`);
      expect(cachedResponse.status).toBe(200);
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      const invalidResponse = await fetch(`${baseUrl}/api/weather/radar/mrms/25/0/0.png`);
      expect(invalidResponse.status).toBe(404);
    } finally {
      fetchSpy.mockRestore();
      clearMrmsTileCache();
    }
  });

  it('GET /api/news returns the news feed response shape', async () => {
    clearNewsCache();
    const response = await fetch(`${baseUrl}/api/news`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as NewsFeedResponse;
    expect(Array.isArray(body.sources)).toBe(true);
    expect(body.sources).toHaveLength(5);
    expect(Array.isArray(body.articles)).toBe(true);
    expect(body.articles.length).toBeGreaterThan(0);
    expect(typeof body.lastSyncedAt).toBe('string');
    expect(body.error).toBeUndefined();

    const refreshResponse = await fetch(`${baseUrl}/api/news?refresh=1`);
    expect(refreshResponse.status).toBe(200);
    const refreshed = (await refreshResponse.json()) as NewsFeedResponse;
    expect(refreshed.sources).toHaveLength(5);
    clearNewsCache();
  });

  it('GET /api/admin/status unauthenticated returns authenticated: false with redacted mealie url', async () => {
    const response = await fetch(`${baseUrl}/api/admin/status`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      authenticated: boolean;
      accounts: unknown[];
      mealie: { configured: boolean; url: string | null; reachable: boolean };
    };
    expect(body.authenticated).toBe(false);
    expect(body.accounts).toEqual([]);
    expect(body.mealie.url).toBeNull();
    expect(body.mealie.reachable).toBe(false);
  });

  it('POST /api/admin/login rejects a wrong PIN with 401', async () => {
    const response = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Invalid PIN');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('POST /api/admin/login accepts the default PIN and sets cookie', async () => {
    const response = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain(`${ADMIN_COOKIE_NAME}=`);
    expect(setCookie?.toLowerCase()).toContain('httponly');
    cookieValue = setCookie?.split(';')[0] ?? '';
    expect(cookieValue.startsWith(`${ADMIN_COOKIE_NAME}=`)).toBe(true);
  });

  it('GET /api/admin/status with the session cookie reports authenticated: true', async () => {
    const response = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Cookie: cookieValue },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      authenticated: boolean;
      accounts: unknown[];
      mealie: { url: string | null };
      newsSources: NewsSource[];
    };
    expect(body.authenticated).toBe(true);
    expect(body.accounts).toHaveLength(3);
    expect(body.newsSources).toHaveLength(5);
  });

  it('GET /api/admin/status redacts recipeSources when logged out and exposes them when logged in', async () => {
    const anonymous = await fetch(`${baseUrl}/api/admin/status`);
    expect(anonymous.status).toBe(200);
    const anonymousBody = (await anonymous.json()) as { recipeSources: RecipeFeedSource[] };
    expect(anonymousBody.recipeSources).toEqual([]);

    const authenticated = await fetch(`${baseUrl}/api/admin/status`, {
      headers: { Cookie: cookieValue },
    });
    expect(authenticated.status).toBe(200);
    const authenticatedBody = (await authenticated.json()) as {
      recipeSources: RecipeFeedSource[];
    };
    expect(authenticatedBody.recipeSources).toHaveLength(5);
    expect(
      authenticatedBody.recipeSources.find((source) => source.id === 'smitten-kitchen'),
    ).toMatchObject({
      name: 'Smitten Kitchen',
      url: 'https://feeds.feedburner.com/smittenkitchen',
      enabled: true,
      builtIn: true,
    });
    expect(
      authenticatedBody.recipeSources.find((source) => source.id === 'budget-bytes')?.enabled,
    ).toBe(false);
  });

  it('POST /api/admin/news/sources/:id/toggle requires auth and toggles when authenticated', async () => {
    resetKioskStore();
    try {
      const unauthorized = await fetch(`${baseUrl}/api/admin/news/sources/fox/toggle`, {
        method: 'POST',
      });
      expect(unauthorized.status).toBe(401);
      const unauthorizedBody = (await unauthorized.json()) as { error: string };
      expect(unauthorizedBody.error).toBe('Unauthorized');

      const response = await fetch(`${baseUrl}/api/admin/news/sources/fox/toggle`, {
        method: 'POST',
        headers: { Cookie: cookieValue },
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { ok: boolean; sources: NewsSource[] };
      expect(body.ok).toBe(true);
      expect(body.sources.find((source) => source.id === 'fox')?.enabled).toBe(false);

      const missing = await fetch(`${baseUrl}/api/admin/news/sources/nope/toggle`, {
        method: 'POST',
        headers: { Cookie: cookieValue },
      });
      expect(missing.status).toBe(404);
    } finally {
      resetKioskStore();
      clearNewsCache();
    }
  });

  it('POST and DELETE /api/admin/news/sources manage custom feeds and protect built-ins', async () => {
    resetKioskStore();
    try {
      const invalid = await fetch(`${baseUrl}/api/admin/news/sources`, {
        method: 'POST',
        headers: { Cookie: cookieValue, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad', url: 'ftp://example.com/feed' }),
      });
      expect(invalid.status).toBe(400);

      const createdResponse = await fetch(`${baseUrl}/api/admin/news/sources`, {
        method: 'POST',
        headers: { Cookie: cookieValue, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Example Feed', url: 'https://example.com/feed.xml' }),
      });
      expect(createdResponse.status).toBe(201);
      const created = (await createdResponse.json()) as {
        ok: boolean;
        source: NewsSource;
        sources: NewsSource[];
      };
      expect(created.ok).toBe(true);
      expect(created.source).toMatchObject({
        name: 'Example Feed',
        url: 'https://example.com/feed.xml',
        enabled: true,
        builtIn: false,
      });
      expect(created.sources.some((source) => source.id === created.source.id)).toBe(true);

      const deleteBuiltIn = await fetch(`${baseUrl}/api/admin/news/sources/fox`, {
        method: 'DELETE',
        headers: { Cookie: cookieValue },
      });
      expect(deleteBuiltIn.status).toBe(400);

      const deleted = await fetch(
        `${baseUrl}/api/admin/news/sources/${created.source.id}`,
        { method: 'DELETE', headers: { Cookie: cookieValue } },
      );
      expect(deleted.status).toBe(200);
      const deletedBody = (await deleted.json()) as { ok: boolean; sources: NewsSource[] };
      expect(deletedBody.ok).toBe(true);
      expect(deletedBody.sources.some((source) => source.id === created.source.id)).toBe(false);

      const missing = await fetch(`${baseUrl}/api/admin/news/sources/does-not-exist`, {
        method: 'DELETE',
        headers: { Cookie: cookieValue },
      });
      expect(missing.status).toBe(404);
    } finally {
      resetKioskStore();
      clearNewsCache();
    }
  });

  it('POST and DELETE /api/admin/recipe-sources manage custom feeds, toggle, and protect built-ins', async () => {
    resetKioskStore();
    clearRecipeFeedCache();
    try {
      const unauthorizedToggle = await fetch(
        `${baseUrl}/api/admin/recipe-sources/smitten-kitchen/toggle`,
        { method: 'POST' },
      );
      expect(unauthorizedToggle.status).toBe(401);
      const unauthorizedCreate = await fetch(`${baseUrl}/api/admin/recipe-sources`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Nope', url: 'https://example.com/feed.xml' }),
      });
      expect(unauthorizedCreate.status).toBe(401);

      const toggleResponse = await fetch(
        `${baseUrl}/api/admin/recipe-sources/smitten-kitchen/toggle`,
        { method: 'POST', headers: { Cookie: cookieValue } },
      );
      expect(toggleResponse.status).toBe(200);
      const toggled = (await toggleResponse.json()) as {
        ok: boolean;
        sources: RecipeFeedSource[];
      };
      expect(toggled.ok).toBe(true);
      expect(toggled.sources.find((source) => source.id === 'smitten-kitchen')?.enabled).toBe(
        false,
      );

      const missingToggle = await fetch(`${baseUrl}/api/admin/recipe-sources/nope/toggle`, {
        method: 'POST',
        headers: { Cookie: cookieValue },
      });
      expect(missingToggle.status).toBe(404);

      const invalid = await fetch(`${baseUrl}/api/admin/recipe-sources`, {
        method: 'POST',
        headers: { Cookie: cookieValue, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad', url: 'ftp://example.com/feed' }),
      });
      expect(invalid.status).toBe(400);

      const createdResponse = await fetch(`${baseUrl}/api/admin/recipe-sources`, {
        method: 'POST',
        headers: { Cookie: cookieValue, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'My Recipe Feed',
          url: 'https://example.com/recipes.xml',
        }),
      });
      expect(createdResponse.status).toBe(201);
      const created = (await createdResponse.json()) as {
        ok: boolean;
        source: RecipeFeedSource;
        sources: RecipeFeedSource[];
      };
      expect(created.ok).toBe(true);
      expect(created.source).toMatchObject({
        name: 'My Recipe Feed',
        url: 'https://example.com/recipes.xml',
        enabled: true,
        builtIn: false,
      });
      expect(created.source.id).toMatch(/^custom-/);
      expect(created.sources.some((source) => source.id === created.source.id)).toBe(true);

      const deleteBuiltIn = await fetch(
        `${baseUrl}/api/admin/recipe-sources/smitten-kitchen`,
        { method: 'DELETE', headers: { Cookie: cookieValue } },
      );
      expect(deleteBuiltIn.status).toBe(400);

      const deleted = await fetch(
        `${baseUrl}/api/admin/recipe-sources/${created.source.id}`,
        { method: 'DELETE', headers: { Cookie: cookieValue } },
      );
      expect(deleted.status).toBe(200);
      const deletedBody = (await deleted.json()) as {
        ok: boolean;
        sources: RecipeFeedSource[];
      };
      expect(deletedBody.ok).toBe(true);
      expect(deletedBody.sources.some((source) => source.id === created.source.id)).toBe(false);

      const missing = await fetch(`${baseUrl}/api/admin/recipe-sources/does-not-exist`, {
        method: 'DELETE',
        headers: { Cookie: cookieValue },
      });
      expect(missing.status).toBe(404);
    } finally {
      resetKioskStore();
      clearRecipeFeedCache();
    }
  });

  it('GET /api/mealie/discover and /feeds return the recipe feed and ?refresh=1 refetches live feeds', async () => {
    resetKioskStore();
    clearRecipeFeedCache();
    resetRecipeDb();
    const rss = (name: string, sourceId: string) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>${name}</title>
  <item>
    <title>${name} Skillet</title>
    <link>https://example.com/${sourceId}/skillet</link>
    <description>Summary for ${name}</description>
    <content:encoded><![CDATA[<img src="https://cdn.example.com/${sourceId}.jpg" />]]></content:encoded>
    <pubDate>Thu, 25 Dec 2026 10:00:00 GMT</pubDate>
    <category>Dinner</category>
  </item>
</channel></rss>`;
    const realFetch = globalThis.fetch.bind(globalThis);
    let rssFetchCount = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (
        url.startsWith('https://feeds.feedburner.com/smittenkitchen') ||
        url.startsWith('https://www.skinnytaste.com/feed/') ||
        url.startsWith('https://www.halfbakedharvest.com/feed/')
      ) {
        rssFetchCount += 1;
        if (url.includes('smittenkitchen')) {
          return Promise.resolve(new Response(rss('Smitten Kitchen', 'smitten-kitchen'), { status: 200 }));
        }
        if (url.includes('skinnytaste')) {
          return Promise.resolve(new Response(rss('Skinnytaste', 'skinnytaste'), { status: 200 }));
        }
        return Promise.resolve(
          new Response(rss('Half Baked Harvest', 'half-baked-harvest'), { status: 200 }),
        );
      }
      return realFetch(input, init);
    });

    try {
      const response = await fetch(`${baseUrl}/api/mealie/discover`);
      expect(response.status).toBe(200);
      const first = (await response.json()) as RecipeFeedResponse;
      expect(first.sources).toHaveLength(5);
      expect(first.items).toHaveLength(3);
      expect(rssFetchCount).toBe(3);

      const cachedResponse = await fetch(`${baseUrl}/api/mealie/feeds`);
      expect(cachedResponse.status).toBe(200);
      const cached = (await cachedResponse.json()) as RecipeFeedResponse;
      expect(cached.items).toHaveLength(3);
      expect(rssFetchCount).toBe(3);

      const refreshedResponse = await fetch(`${baseUrl}/api/mealie/discover?refresh=1`);
      expect(refreshedResponse.status).toBe(200);
      const refreshed = (await refreshedResponse.json()) as RecipeFeedResponse;
      expect(refreshed.items).toHaveLength(3);
      expect(refreshed.totalArchived).toBe(3);
      expect(rssFetchCount).toBe(6);
    } finally {
      fetchSpy.mockRestore();
      clearRecipeFeedCache();
      resetKioskStore();
      resetRecipeDb();
    }
  });

  it('POST /api/mealie/discover/backfill pages through feeds, stops when no new items, and reports totals', async () => {
    resetKioskStore();
    clearRecipeFeedCache();
    resetRecipeDb();
    const rss = (sourceId: string, slug: string, published: string) => `<?xml version="1.0"?>
<rss version="2.0">
<channel><title>${sourceId}</title>
  <item>
    <title>${sourceId} ${slug}</title>
    <link>https://example.com/${sourceId}/${slug}</link>
    <description>Summary for ${slug}</description>
    <pubDate>${published}</pubDate>
    <category>Dinner</category>
  </item>
</channel></rss>`;
    const realFetch = globalThis.fetch.bind(globalThis);
    const requestedUrls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (
        url.startsWith('https://feeds.feedburner.com/smittenkitchen') ||
        url.startsWith('https://www.skinnytaste.com/feed/') ||
        url.startsWith('https://www.halfbakedharvest.com/feed/')
      ) {
        requestedUrls.push(url);
        const parsed = new URL(url);
        const page = parsed.searchParams.get('paged') ?? '1';
        if (url.includes('smittenkitchen')) {
          return Promise.resolve(
            new Response(rss('smitten-kitchen', 'same', 'Thu, 25 Dec 2026 10:00:00 GMT'), {
              status: 200,
            }),
          );
        }
        if (url.includes('skinnytaste')) {
          if (page === '2' || page === '3') {
            return Promise.resolve(
              new Response(rss('skinnytaste', `page-${page}`, 'Thu, 25 Dec 2026 11:00:00 GMT'), {
                status: 200,
              }),
            );
          }
          return Promise.resolve(new Response(rss('skinnytaste', 'page-3', 'Thu, 25 Dec 2026 11:00:00 GMT'), { status: 200 }));
        }
        return Promise.resolve(new Response('<rss><channel></channel></rss>', { status: 200 }));
      }
      return realFetch(input, init);
    });

    try {
      const response = await fetch(`${baseUrl}/api/mealie/discover/backfill`, {
        method: 'POST',
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        added: number;
        totalArchived: number;
        sourcesSynced: number;
        error?: string;
      };
      expect(body.error).toBeUndefined();
      expect(body.added).toBe(3);
      expect(body.totalArchived).toBe(3);
      expect(body.sourcesSynced).toBe(3);
      expect(requestedUrls).toContain('https://www.skinnytaste.com/feed/?paged=2');
      expect(requestedUrls).toContain('https://www.skinnytaste.com/feed/?paged=3');
      const smittenCalls = requestedUrls.filter((url) => url.includes('smittenkitchen'));
      expect(smittenCalls).toHaveLength(2);
      expect(smittenCalls.every((url) => /[?&]paged=[23]$/.test(url))).toBe(true);
      const skinnyCalls = requestedUrls.filter((url) => url.includes('skinnytaste'));
      expect(skinnyCalls).toHaveLength(3);
    } finally {
      fetchSpy.mockRestore();
      clearRecipeFeedCache();
      resetKioskStore();
      resetRecipeDb();
    }
  });

  it('GET /api/mealie/discover?q= searches FTS5 and persists scraped recipe details', async () => {
    resetKioskStore();
    clearRecipeFeedCache();
    resetRecipeDb();
    clearRecipePreviewCache();
    const sourceUrl = 'https://www.skinnytaste.com/lemon-chicken/';
    const rss = `<?xml version="1.0"?>
<rss version="2.0">
<channel><title>Skinnytaste</title>
  <item>
    <title>Lemon Chicken</title>
    <link>${sourceUrl}</link>
    <description>Bright and herby.</description>
    <pubDate>Thu, 25 Dec 2026 11:00:00 GMT</pubDate>
    <category>Dinner</category>
  </item>
</channel></rss>`;
    const html = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Lemon Chicken",
        "description": "Bright and herby.",
        "prepTime": "PT10M",
        "cookTime": "PT25M",
        "totalTime": "PT35M",
        "recipeYield": "4 servings",
        "recipeIngredient": ["4 chicken thighs", "1 cup grated parmesan"],
        "recipeInstructions": [
          { "@type": "HowToStep", "text": "Roast the chicken." }
        ]
      }
      </script>
      </head><body></body></html>`;
    const realFetch = globalThis.fetch.bind(globalThis);
    let scrapeCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://feeds.feedburner.com/smittenkitchen')) {
        return Promise.resolve(new Response('<rss><channel></channel></rss>', { status: 200 }));
      }
      if (url.startsWith('https://www.skinnytaste.com/feed/')) {
        return Promise.resolve(new Response(rss, { status: 200 }));
      }
      if (url.startsWith('https://www.halfbakedharvest.com/feed/')) {
        return Promise.resolve(new Response('<rss><channel></channel></rss>', { status: 200 }));
      }
      if (url === sourceUrl) {
        scrapeCalls += 1;
        return Promise.resolve(
          new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }),
        );
      }
      return realFetch(input, init);
    });

    try {
      const discovered = await fetch(`${baseUrl}/api/mealie/discover?refresh=1`);
      expect(discovered.status).toBe(200);
      const feed = (await discovered.json()) as RecipeFeedResponse;
      expect(feed.items).toHaveLength(1);
      expect(feed.totalArchived).toBe(1);

      const search = await fetch(`${baseUrl}/api/mealie/discover?q=chicken%20%26%20lemon!`);
      expect(search.status).toBe(200);
      const searchBody = (await search.json()) as RecipeFeedResponse;
      expect(searchBody.items.map((item) => item.link)).toEqual([sourceUrl]);

      const payload = {
        url: sourceUrl,
        title: 'Lemon Chicken',
        summary: 'Bright and herby.',
        categories: ['Dinner'],
        sourceName: 'Skinnytaste',
      };
      const firstPreview = await fetch(`${baseUrl}/api/mealie/discover/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(firstPreview.status).toBe(200);
      const firstDetail = (await firstPreview.json()) as MealieRecipeDetail;
      expect(firstDetail.ingredients.map((item) => item.display)).toEqual([
        '4 chicken thighs',
        '1 cup grated parmesan',
      ]);
      expect(scrapeCalls).toBe(1);

      clearRecipePreviewCache();
      const secondPreview = await fetch(`${baseUrl}/api/mealie/discover/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(secondPreview.status).toBe(200);
      const secondDetail = (await secondPreview.json()) as MealieRecipeDetail;
      expect(secondDetail).toMatchObject({
        name: 'Lemon Chicken',
        prepTime: '10 min',
        performTime: '25 min',
        totalTime: '35 min',
        recipeYield: '4 servings',
        orgUrl: sourceUrl,
      });
      expect(secondDetail.ingredients.map((item) => item.display)).toEqual([
        '4 chicken thighs',
        '1 cup grated parmesan',
      ]);
      expect(scrapeCalls).toBe(1);

      const ingredientSearch = await fetch(`${baseUrl}/api/mealie/discover?q=parmesan`);
      expect(ingredientSearch.status).toBe(200);
      const ingredientBody = (await ingredientSearch.json()) as RecipeFeedResponse;
      expect(ingredientBody.items.map((item) => item.link)).toEqual([sourceUrl]);

      const noMatch = await fetch(`${baseUrl}/api/mealie/discover?q=zzzznotfound`);
      expect(noMatch.status).toBe(200);
      const noMatchBody = (await noMatch.json()) as RecipeFeedResponse;
      expect(noMatchBody.items).toHaveLength(0);
      expect(noMatchBody.totalArchived).toBe(1);
    } finally {
      fetchSpy.mockRestore();
      clearRecipePreviewCache();
      clearRecipeFeedCache();
      resetKioskStore();
      resetRecipeDb();
    }
  });

  it('POST /api/admin/sync with the session cookie returns 200', async () => {
    const response = await fetch(`${baseUrl}/api/admin/sync`, {
      method: 'POST',
      headers: { Cookie: cookieValue },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      authenticated: boolean;
      accounts: unknown[];
      mealie: { url: string | null; reachable: boolean };
      syncIntervalMs: number;
    };
    expect(body.authenticated).toBe(true);
    expect(body.accounts).toHaveLength(3);
    expect(body.syncIntervalMs).toBe(300000);
  });

  it('POST /api/admin/sync without the cookie returns 401', async () => {
    const response = await fetch(`${baseUrl}/api/admin/sync`, { method: 'POST' });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Unauthorized');
  });

  it('GET /api/sports/dolphins returns the Dolphins status shape', async () => {
    const response = await fetch(`${baseUrl}/api/sports/dolphins`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as DolphinsGameStatus;
    expect(['live', 'upcoming', 'none']).toContain(body.status);
    expect(typeof body.lastSyncedAt).toBe('string');
  });

  it('GET /api/sports/dolphins?refresh=1 returns 200', async () => {
    const response = await fetch(`${baseUrl}/api/sports/dolphins?refresh=1`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as DolphinsGameStatus;
    expect(['live', 'upcoming', 'none']).toContain(body.status);
  });

  it('GET /api/unknown returns 404 JSON', async () => {
    const response = await fetch(`${baseUrl}/api/unknown`);
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type') ?? '').toContain('application/json');
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Not found');
  });
});

describe('Calendar and Mealie CRUD', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp(
      makeConfig({ googleAccounts: [], mealieUrl: '', mealieApiToken: '' }),
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    resetKioskStore();
    clearCalendarCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetKioskStore();
    clearCalendarCache();
  });

  it('creates, edits, moves, and deletes a calendar event', async () => {
    const createResponse = await fetch(`${baseUrl}/api/calendar/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Dentist',
        date: '2026-12-28',
        endDate: '2026-12-30',
        allDay: false,
        startTime: '14:30',
        endTime: '15:15',
        accountId: 'demo-family',
        location: 'Downtown Clinic',
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as CalendarEventItem;
    expect(created.id).toMatch(/^local-/);
    expect(created).toMatchObject({
      title: 'Dentist',
      accountId: 'demo-family',
      accountLabel: 'Family Calendar',
      start: '2026-12-28T14:30:00',
      end: '2026-12-30T15:15:00',
      allDay: false,
      location: 'Downtown Clinic',
      editable: true,
    });

    const afterCreate = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    expect(afterCreate.status).toBe(200);
    const createdData = (await afterCreate.json()) as {
      events: CalendarEventItem[];
    };
    expect(createdData.events.some((event) => event.id === created.id)).toBe(true);

    const updateResponse = await fetch(`${baseUrl}/api/calendar/events/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Dentist (moved)',
        date: '2026-12-29',
        endDate: '2026-12-31',
        allDay: true,
      }),
    });
    expect(updateResponse.status).toBe(200);
    const updated = (await updateResponse.json()) as CalendarEventItem;
    expect(updated).toMatchObject({
      id: created.id,
      title: 'Dentist (moved)',
      start: '2026-12-29',
      end: '2027-01-01',
      allDay: true,
    });

    const afterUpdate = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const updatedData = (await afterUpdate.json()) as {
      events: CalendarEventItem[];
    };
    const movedEvent = updatedData.events.find((event) => event.id === created.id);
    expect(movedEvent?.title).toBe('Dentist (moved)');
    expect(movedEvent?.start).toBe('2026-12-29');

    const deleteResponse = await fetch(`${baseUrl}/api/calendar/events/${created.id}`, {
      method: 'DELETE',
    });
    expect(deleteResponse.status).toBe(200);
    expect(await deleteResponse.json()).toEqual({ ok: true });

    const secondDelete = await fetch(`${baseUrl}/api/calendar/events/${created.id}`, {
      method: 'DELETE',
    });
    expect(secondDelete.status).toBe(404);

    const afterDelete = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const deletedData = (await afterDelete.json()) as {
      events: CalendarEventItem[];
    };
    expect(deletedData.events.some((event) => event.id === created.id)).toBe(false);
  });

  it('validates calendar event input and hides edited demo events on delete', async () => {
    const missingTitle = await fetch(`${baseUrl}/api/calendar/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '', date: '2026-12-28', allDay: true }),
    });
    expect(missingTitle.status).toBe(400);

    const badDate = await fetch(`${baseUrl}/api/calendar/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Bad date', date: '2026-13-40', allDay: true }),
    });
    expect(badDate.status).toBe(400);

    const unknownPatch = await fetch(`${baseUrl}/api/calendar/events/demo-does-not-exist`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Nope' }),
    });
    expect(unknownPatch.status).toBe(404);

    const initialResponse = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const initialData = (await initialResponse.json()) as {
      events: CalendarEventItem[];
    };
    const demoEvent = initialData.events.find((event) => event.id === 'demo-family-dinner');
    expect(demoEvent).toBeTruthy();

    const patchResponse = await fetch(
      `${baseUrl}/api/calendar/events/demo-family-dinner`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Family Dinner Out', location: 'Diner' }),
      },
    );
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as CalendarEventItem;
    expect(patched).toMatchObject({
      id: 'demo-family-dinner',
      title: 'Family Dinner Out',
      location: 'Diner',
      editable: true,
    });

    const afterPatch = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const afterPatchData = (await afterPatch.json()) as {
      events: CalendarEventItem[];
    };
    const overridden = afterPatchData.events.find((event) => event.id === 'demo-family-dinner');
    expect(overridden?.title).toBe('Family Dinner Out');
    expect(overridden?.location).toBe('Diner');

    const hideResponse = await fetch(`${baseUrl}/api/calendar/events/demo-family-dinner`, {
      method: 'DELETE',
    });
    expect(hideResponse.status).toBe(200);

    const afterHide = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const afterHideData = (await afterHide.json()) as {
      events: CalendarEventItem[];
    };
    expect(afterHideData.events.some((event) => event.id === 'demo-family-dinner')).toBe(false);
  });

  it('schedules a Mealie recipe, shows it on the calendar and dashboard, moves it, and deletes it', async () => {
    const scheduleResponse = await fetch(`${baseUrl}/api/mealie/mealplan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-30',
        entryType: 'dinner',
        recipeId: 'demo-one-pot-lemon-pasta',
        recipeSlug: 'one-pot-lemon-pasta',
        recipeName: 'One-Pot Lemon Pasta',
        imageUrl: null,
      }),
    });
    expect(scheduleResponse.status).toBe(201);
    const plan = (await scheduleResponse.json()) as MealieMealPlanItem;
    expect(plan.id).toMatch(/^local-meal-/);
    expect(plan).toMatchObject({
      date: '2026-12-30',
      entryType: 'dinner',
      title: 'One-Pot Lemon Pasta',
      recipeId: 'demo-one-pot-lemon-pasta',
      recipeSlug: 'one-pot-lemon-pasta',
      recipeName: 'One-Pot Lemon Pasta',
    });

    const dashboardResponse = await fetch(`${baseUrl}/api/mealie/dashboard`);
    expect(dashboardResponse.status).toBe(200);
    const dashboard = (await dashboardResponse.json()) as MealieDashboardResponse;
    expect(dashboard.demoMode).toBe(true);
    expect(dashboard.mealPlan).toHaveLength(5);
    expect(dashboard.mealPlan.some((item) => item.id === plan.id)).toBe(true);

    const calendarResponse = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    expect(calendarResponse.status).toBe(200);
    const calendarData = (await calendarResponse.json()) as {
      accounts: Array<{ id: string; label: string }>;
      events: CalendarEventItem[];
    };
    expect(calendarData.accounts.some((account) => account.id === 'mealie-meals')).toBe(true);
    const calendarEvent = calendarData.events.find(
      (event) => event.id === `mealie-${plan.id}`,
    );
    expect(calendarEvent).toMatchObject({
      id: `mealie-${plan.id}`,
      accountId: 'mealie-meals',
      accountLabel: 'Mealie Meals',
      color: '#f59e0b',
      title: 'Dinner: One-Pot Lemon Pasta',
      start: '2026-12-30',
      end: '2026-12-31',
      allDay: true,
      editable: true,
      kind: 'mealie',
      mealiePlanId: plan.id,
      mealieRecipeId: 'demo-one-pot-lemon-pasta',
      mealieRecipeSlug: 'one-pot-lemon-pasta',
      mealType: 'dinner',
    });

    const moveResponse = await fetch(`${baseUrl}/api/mealie/mealplan/${plan.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2027-01-02' }),
    });
    expect(moveResponse.status).toBe(200);
    const moved = (await moveResponse.json()) as MealieMealPlanItem;
    expect(moved.date).toBe('2027-01-02');

    const movedDashboardResponse = await fetch(`${baseUrl}/api/mealie/dashboard`);
    const movedDashboard = (await movedDashboardResponse.json()) as MealieDashboardResponse;
    const movedPlan = movedDashboard.mealPlan.find((item) => item.id === plan.id);
    expect(movedPlan?.date).toBe('2027-01-02');

    const movedCalendarResponse = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const movedCalendar = (await movedCalendarResponse.json()) as {
      events: CalendarEventItem[];
    };
    const movedEvent = movedCalendar.events.find(
      (event) => event.id === `mealie-${plan.id}`,
    );
    expect(movedEvent?.start).toBe('2027-01-02');
    expect(movedEvent?.end).toBe('2027-01-03');

    const deleteResponse = await fetch(`${baseUrl}/api/mealie/mealplan/${plan.id}`, {
      method: 'DELETE',
    });
    expect(deleteResponse.status).toBe(200);
    expect(await deleteResponse.json()).toEqual({ ok: true });

    const afterDeleteDashboardResponse = await fetch(`${baseUrl}/api/mealie/dashboard`);
    const afterDeleteDashboard = (await afterDeleteDashboardResponse.json()) as MealieDashboardResponse;
    expect(afterDeleteDashboard.mealPlan.some((item) => item.id === plan.id)).toBe(false);

    const afterDeleteCalendarResponse = await fetch(`${baseUrl}/api/calendar?refresh=1`);
    const afterDeleteCalendar = (await afterDeleteCalendarResponse.json()) as {
      events: CalendarEventItem[];
    };
    expect(
      afterDeleteCalendar.events.some((event) => event.id === `mealie-${plan.id}`),
    ).toBe(false);

    const secondDelete = await fetch(`${baseUrl}/api/mealie/mealplan/${plan.id}`, {
      method: 'DELETE',
    });
    expect(secondDelete.status).toBe(404);
  });

  it('validates Mealie meal plan scheduling input', async () => {
    const badDate = await fetch(`${baseUrl}/api/mealie/mealplan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: 'not-a-date',
        entryType: 'dinner',
        recipeName: 'Soup',
      }),
    });
    expect(badDate.status).toBe(400);

    const badEntryType = await fetch(`${baseUrl}/api/mealie/mealplan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-30',
        entryType: 'brunch',
        recipeName: 'Soup',
      }),
    });
    expect(badEntryType.status).toBe(400);

    const missingName = await fetch(`${baseUrl}/api/mealie/mealplan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-30',
        entryType: 'dinner',
        recipeName: '   ',
      }),
    });
    expect(missingName.status).toBe(400);

    const unknownMove = await fetch(`${baseUrl}/api/mealie/mealplan/does-not-exist`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-31' }),
    });
    expect(unknownMove.status).toBe(404);

    const badMoveDate = await fetch(`${baseUrl}/api/mealie/mealplan/demo-meal-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: 'nope' }),
    });
    expect(badMoveDate.status).toBe(400);
  });

  it('merges local Meal plans with demo items and moves/delete service items directly', async () => {
    const config = makeConfig({ googleAccounts: [], mealieUrl: '', mealieApiToken: '' });
    const scheduled = await scheduleMealieMealPlan(config, {
      date: '2026-12-31',
      entryType: 'breakfast',
      recipeName: 'Blueberry Oat Pancakes',
      recipeId: 'demo-blueberry-oat-pancakes',
    });
    const itemsAfterSchedule = await getMealPlanItemsForCalendar(config);
    expect(itemsAfterSchedule.some((item) => item.id === scheduled.id)).toBe(true);
    expect(itemsAfterSchedule).toHaveLength(5);

    const movedDemo = await moveMealieMealPlan(config, 'demo-meal-2', '2027-01-03');
    expect(movedDemo?.date).toBe('2027-01-03');
    const itemsAfterMove = await getMealPlanItemsForCalendar(config);
    expect(itemsAfterMove.find((item) => item.id === 'demo-meal-2')?.date).toBe('2027-01-03');

    expect(await deleteMealieMealPlan(config, 'demo-meal-2')).toBe(true);
    const itemsAfterDelete = await getMealPlanItemsForCalendar(config);
    expect(itemsAfterDelete.some((item) => item.id === 'demo-meal-2')).toBe(false);
    expect(await deleteMealieMealPlan(config, 'demo-meal-2')).toBe(false);
  });

  it('POST /api/mealie/recipes/import validates input and stores, deduplicates, and exposes local recipes', async () => {
    const invalidUrl = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'ftp://example.com/recipe' }),
    });
    expect(invalidUrl.status).toBe(400);
    const invalidUrlBody = (await invalidUrl.json()) as { error: string };
    expect(invalidUrlBody.error).toContain('http(s) URL');

    const notObject = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(['https://example.com/recipe']),
    });
    expect(notObject.status).toBe(400);

    const payload = {
      url: 'https://smittenkitchen.com/2026/12/sheet-pan-lemon-chicken/',
      title: 'Sheet-Pan Lemon Chicken',
      summary: 'Golden chicken with lemon and potatoes.',
      imageUrl: 'https://cdn.example.com/lemon-chicken.jpg',
      categories: ['Dinner', 'Chicken'],
      sourceName: 'Smitten Kitchen',
    };
    const firstResponse = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(firstResponse.status).toBe(201);
    const first = (await firstResponse.json()) as ImportMealieRecipeResponse;
    expect(first.importedToMealie).toBe(false);
    expect(first.message).toBe('Saved to local kitchen (Mealie demo mode)');
    expect(first.recipe).toMatchObject({
      name: 'Sheet-Pan Lemon Chicken',
      description: 'Golden chicken with lemon and potatoes.',
      imageUrl: 'https://cdn.example.com/lemon-chicken.jpg',
      categories: ['Dinner', 'Chicken'],
      tags: ['Smitten Kitchen'],
      orgUrl: payload.url,
      ingredients: [],
      instructions: [],
    });
    expect(first.recipe.id).toMatch(/^local-/);
    expect(first.recipe.slug).toBe('sheet-pan-lemon-chicken');

    const secondResponse = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, summary: 'Updated summary.' }),
    });
    expect(secondResponse.status).toBe(201);
    const second = (await secondResponse.json()) as ImportMealieRecipeResponse;
    expect(second.recipe.id).toBe(first.recipe.id);
    expect(second.recipe.slug).toBe(first.recipe.slug);
    expect(second.recipe.description).toBe('Updated summary.');

    const dashboardResponse = await fetch(`${baseUrl}/api/mealie`);
    expect(dashboardResponse.status).toBe(200);
    const dashboard = (await dashboardResponse.json()) as MealieDashboardResponse;
    expect(dashboard.recipes).toHaveLength(7);
    expect(dashboard.recipes.find((recipe) => recipe.slug === first.recipe.slug)).toMatchObject({
      name: 'Sheet-Pan Lemon Chicken',
      description: 'Updated summary.',
    });

    const filteredResponse = await fetch(`${baseUrl}/api/mealie?search=lemon%20chicken`);
    const filtered = (await filteredResponse.json()) as MealieDashboardResponse;
    expect(filtered.recipes.some((recipe) => recipe.slug === first.recipe.slug)).toBe(true);

    const noMatchResponse = await fetch(`${baseUrl}/api/mealie?search=zzzz-no-match`);
    const noMatch = (await noMatchResponse.json()) as MealieDashboardResponse;
    expect(noMatch.recipes).toHaveLength(0);

    const detailResponse = await fetch(
      `${baseUrl}/api/mealie/recipes/${first.recipe.slug}`,
    );
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as ImportMealieRecipeResponse['recipe'];
    expect(detail).toMatchObject({
      id: first.recipe.id,
      slug: first.recipe.slug,
      orgUrl: payload.url,
      ingredients: [],
      instructions: [],
    });

    const sameSlugResponse = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        url: 'https://example.com/another/sheet-pan-lemon-chicken',
        title: 'Sheet-Pan Lemon Chicken',
      }),
    });
    expect(sameSlugResponse.status).toBe(201);
    const sameSlug = (await sameSlugResponse.json()) as ImportMealieRecipeResponse;
    expect(sameSlug.recipe.slug).toBe(first.recipe.slug);

    const afterSlugDashboardResponse = await fetch(`${baseUrl}/api/mealie`);
    const afterSlugDashboard =
      (await afterSlugDashboardResponse.json()) as MealieDashboardResponse;
    expect(afterSlugDashboard.recipes).toHaveLength(7);
  });
});

describe('Mealie live recipe import', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp(
      makeConfig({
        googleAccounts: [],
        mealieUrl: 'https://mealie.example.com',
        mealieApiToken: 'test-mealie-token',
        mealieTimeoutMs: 2500,
      }),
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    resetKioskStore();
    clearRecipeFeedCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetKioskStore();
  });

  it('POST /api/mealie/recipes/import calls Mealie create/url and returns importedToMealie: true', async () => {
    const sourceUrl = 'https://smittenkitchen.com/2026/12/sheet-pan-lemon-chicken/';
    const realFetch = globalThis.fetch.bind(globalThis);
    let createInit: RequestInit | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://mealie.example.com/api/recipes/create/url') {
        createInit = init;
        return Promise.resolve(
          new Response(JSON.stringify('sheet-pan-lemon-chicken'), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url === 'https://mealie.example.com/api/recipes/sheet-pan-lemon-chicken') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'mealie-recipe-1',
              slug: 'sheet-pan-lemon-chicken',
              name: 'Sheet-Pan Lemon Chicken',
              description: 'Imported into Mealie.',
              recipeIngredient: ['1 whole chicken', '2 lemons'],
              instructions: [{ id: 'step-1', text: 'Roast until golden.' }],
              tags: [{ name: 'Smitten Kitchen' }],
              recipeCategory: [{ name: 'Dinner' }],
              orgURL: sourceUrl,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return realFetch(input, init);
    });

    const response = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: sourceUrl,
        title: 'Sheet-Pan Lemon Chicken',
        summary: 'Golden chicken with lemon.',
        categories: ['Dinner'],
        sourceName: 'Smitten Kitchen',
      }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as ImportMealieRecipeResponse;
    expect(body.importedToMealie).toBe(true);
    expect(body.message).toBeUndefined();
    expect(body.recipe).toMatchObject({
      id: 'mealie-recipe-1',
      slug: 'sheet-pan-lemon-chicken',
      name: 'Sheet-Pan Lemon Chicken',
      description: 'Imported into Mealie.',
      orgUrl: sourceUrl,
      tags: ['Smitten Kitchen'],
      categories: ['Dinner'],
    });
    expect(body.recipe.ingredients).toHaveLength(2);
    expect(body.recipe.instructions).toHaveLength(1);

    expect(createInit?.method).toBe('POST');
    const headers = createInit?.headers as Record<string, string> | undefined;
    expect(headers?.Authorization).toBe('Bearer test-mealie-token');
    expect(headers?.['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(createInit?.body))).toEqual({
      url: sourceUrl,
      includeTags: true,
    });
    expect(getKioskStore().localRecipes ?? []).toHaveLength(0);
  });

  it('falls back to local storage with the configured message when Mealie scraping fails', async () => {
    const sourceUrl = 'https://example.com/recipes/cozy-soup';
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://mealie.example.com/api/recipes/create/url') {
        return Promise.resolve(new Response('scrape failed', { status: 503 }));
      }
      return realFetch(input, init);
    });

    const response = await fetch(`${baseUrl}/api/mealie/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: sourceUrl, title: 'Cozy Soup' }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as ImportMealieRecipeResponse;
    expect(body.importedToMealie).toBe(false);
    expect(body.message).toBe('Saved locally (Mealie import unavailable)');
    expect(body.recipe).toMatchObject({ name: 'Cozy Soup', orgUrl: sourceUrl });
    expect(getKioskStore().localRecipes ?? []).toHaveLength(1);
  });
});

describe('Recipe preview scraper', () => {
  afterEach(() => {
    clearRecipePreviewCache();
    resetRecipeDb();
    vi.restoreAllMocks();
  });

  it('parseIsoDuration formats ISO 8601 and leaves short human strings intact', () => {
    expect(parseIsoDuration('PT15M')).toBe('15 min');
    expect(parseIsoDuration('PT1H30M')).toBe('1 hr 30 min');
    expect(parseIsoDuration('P0DT0H45M')).toBe('45 min');
    expect(parseIsoDuration('PT1H')).toBe('1 hr');
    expect(parseIsoDuration('25 mins')).toBe('25 mins');
    expect(parseIsoDuration('')).toBeUndefined();
  });

  it('extractRecipeFromHtml parses @graph JSON-LD with sections, entities, image, times, yield', () => {
    const html = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "WebPage", "name": "Recipe page" },
          {
            "@type": "Recipe",
            "name": "Lemon &amp; Herb Chicken",
            "description": "Juicy &amp; bright.",
            "image": [{ "url": "https://cdn.example.com/hero.jpg" }],
            "prepTime": "PT15M",
            "cookTime": "PT1H30M",
            "totalTime": "P0DT1H45M",
            "recipeYield": ["4 servings", "4"],
            "recipeCategory": "Main Course",
            "keywords": "Chicken, Weeknight",
            "recipeIngredient": [
              "&frac12; cup olive oil",
              "2 cloves garlic &ndash; minced",
              "1 lemon &deg; zested"
            ],
            "recipeInstructions": [
              {
                "@type": "HowToSection",
                "name": "Roast",
                "itemListElement": [
                  { "@type": "HowToStep", "text": "Heat oven to 425&deg;F." },
                  {
                    "@type": "HowToStep",
                    "name": "Sear",
                    "text": "Sear chicken until golden &frac12; way."
                  }
                ]
              }
            ]
          }
        ]
      }
      </script>
      </head><body></body></html>
    `;
    const recipe = extractRecipeFromHtml(html, {
      url: 'https://example.com/lemon-chicken',
      title: 'Fallback Title',
      summary: 'Fallback summary.',
      categories: ['Dinner'],
      sourceName: 'Smitten Kitchen',
    });

    expect(recipe).toMatchObject({
      name: 'Lemon & Herb Chicken',
      description: 'Juicy & bright.',
      imageUrl: 'https://cdn.example.com/hero.jpg',
      prepTime: '15 min',
      performTime: '1 hr 30 min',
      totalTime: '1 hr 45 min',
      recipeYield: '4 servings',
      categories: ['Main Course', 'Dinner'],
      tags: ['Chicken', 'Weeknight', 'Smitten Kitchen'],
      orgUrl: 'https://example.com/lemon-chicken',
    });
    expect(recipe.ingredients.map((item) => item.display)).toEqual([
      '1/2 cup olive oil',
      '2 cloves garlic - minced',
      '1 lemon ° zested',
    ]);
    expect(recipe.instructions).toHaveLength(2);
    expect(recipe.instructions[0]).toMatchObject({
      title: 'Roast',
      text: 'Heat oven to 425°F.',
    });
    expect(recipe.instructions[1]).toMatchObject({
      title: 'Sear',
      text: 'Sear chicken until golden 1/2 way.',
    });
  });

  it('extractRecipeFromHtml falls back to WPRM and microdata markup', () => {
    const wprmHtml = `
      <div class="wprm-recipe-ingredients-container">
        <li class="wprm-recipe-ingredient">
          <span class="wprm-recipe-ingredient-amount">1</span>
          <span class="wprm-recipe-ingredient-name">cup flour</span>
        </li>
        <li class="wprm-recipe-ingredient">2 eggs</li>
      </div>
      <div class="wprm-recipe-instructions-container">
        <div class="wprm-recipe-instruction">
          <div class="wprm-recipe-instruction-text">Mix the batter.</div>
        </div>
        <div class="wprm-recipe-instruction">
          <div class="wprm-recipe-instruction-text">Bake for 20 minutes.</div>
        </div>
      </div>
    `;
    const wprm = extractRecipeFromHtml(wprmHtml, {
      url: 'https://example.com/pancakes',
      title: 'Pancakes',
      summary: 'Fluffy pancakes.',
    });
    expect(wprm.name).toBe('Pancakes');
    expect(wprm.description).toBe('Fluffy pancakes.');
    expect(wprm.ingredients.map((item) => item.display)).toEqual(['1 cup flour', '2 eggs']);
    expect(wprm.instructions.map((item) => item.text)).toEqual([
      'Mix the batter.',
      'Bake for 20 minutes.',
    ]);

    const microdataHtml = `
      <ul>
        <li itemprop="recipeIngredient">1 cup milk</li>
        <li itemprop="ingredients">2 tbsp butter</li>
      </ul>
      <div itemprop="recipeInstructions">
        <ol><li>Warm the milk.</li><li>Melt the butter.</li></ol>
      </div>
    `;
    const microdata = extractRecipeFromHtml(microdataHtml, {
      url: 'https://example.com/custard',
      title: 'Custard',
    });
    expect(microdata.ingredients.map((item) => item.display)).toEqual([
      '1 cup milk',
      '2 tbsp butter',
    ]);
    expect(microdata.instructions.map((item) => item.text)).toEqual([
      'Warm the milk.',
      'Melt the butter.',
    ]);
  });
});

describe('Mealie recipe preview HTTP endpoint', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp(makeConfig({ googleAccounts: [] }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    clearRecipePreviewCache();
    resetRecipeDb();
    resetKioskStore();
  });

  afterEach(() => {
    clearRecipePreviewCache();
    resetRecipeDb();
    vi.restoreAllMocks();
  });

  it('POST /api/mealie/discover/preview rejects invalid URLs', async () => {
    const response = await fetch(`${baseUrl}/api/mealie/discover/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'not-a-url' }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain('http(s) URL');
  });

  it('POST /api/mealie/discover/preview extracts ingredients and instructions and caches the result', async () => {
    const sourceUrl = 'https://example.com/recipes/lemon-chicken';
    const html = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Sheet-Pan Lemon Chicken",
        "description": "Golden chicken with lemons.",
        "image": "https://cdn.example.com/lemon-chicken.jpg",
        "prepTime": "PT15M",
        "cookTime": "PT20M",
        "totalTime": "PT35M",
        "recipeYield": "4 servings",
        "recipeIngredient": ["4 chicken thighs", "2 lemons, sliced"],
        "recipeInstructions": [
          { "@type": "HowToStep", "text": "Heat the oven to 425°F." },
          { "@type": "HowToStep", "text": "Roast for 20 minutes." }
        ]
      }
      </script>
      </head><body></body></html>
    `;
    const realFetch = globalThis.fetch.bind(globalThis);
    let scrapeCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === sourceUrl) {
        scrapeCalls += 1;
        return Promise.resolve(
          new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }),
        );
      }
      return realFetch(input, init);
    });

    const payload = {
      url: sourceUrl,
      title: 'Sheet-Pan Lemon Chicken',
      summary: 'Golden chicken with lemons.',
      imageUrl: 'https://cdn.example.com/fallback.jpg',
      categories: ['Dinner'],
      sourceName: 'Smitten Kitchen',
    };
    const firstResponse = await fetch(`${baseUrl}/api/mealie/discover/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(firstResponse.status).toBe(200);
    const first = (await firstResponse.json()) as MealieRecipeDetail;
    expect(first).toMatchObject({
      name: 'Sheet-Pan Lemon Chicken',
      description: 'Golden chicken with lemons.',
      imageUrl: 'https://cdn.example.com/lemon-chicken.jpg',
      prepTime: '15 min',
      performTime: '20 min',
      totalTime: '35 min',
      recipeYield: '4 servings',
      categories: ['Dinner'],
      tags: ['Smitten Kitchen'],
      orgUrl: sourceUrl,
    });
    expect(first.ingredients.map((item) => item.display)).toEqual([
      '4 chicken thighs',
      '2 lemons, sliced',
    ]);
    expect(first.instructions.map((item) => item.text)).toEqual([
      'Heat the oven to 425°F.',
      'Roast for 20 minutes.',
    ]);

    const secondResponse = await fetch(`${baseUrl}/api/mealie/discover/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(secondResponse.status).toBe(200);
    const second = (await secondResponse.json()) as MealieRecipeDetail;
    expect(second.name).toBe('Sheet-Pan Lemon Chicken');
    expect(second.ingredients).toHaveLength(2);
    expect(scrapeCalls).toBe(1);
  });
});
