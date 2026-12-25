import type { AppConfig } from '../config.js';
import type {
  WeatherConditionKind,
  WeatherDailyItem,
  WeatherHourlyItem,
  WeatherRadarFrame,
  WeatherRadarResponse,
  WeatherResponse,
} from '../../shared/types.js';

const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const RAINVIEWER_MAPS_URL = 'https://api.rainviewer.com/public/weather-maps.json';
const NEXRAD_TILE_URL_TEMPLATE =
  'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png';
const MRMS_GETMAP_URL = 'https://nowcoast.noaa.gov/geoserver/weather_radar/ows';
const MRMS_CAPABILITIES_URL =
  'https://nowcoast.noaa.gov/geoserver/weather_radar/ows?service=WMS&version=1.3.0&request=GetCapabilities';
const MRMS_LAYER_NAME = 'conus_base_reflectivity_mosaic';
const NOAA_USER_AGENT = 'momdashboard/1.0';
const WORLD_HALF = 20037508.342789244;
const REQUEST_TIMEOUT_MS = 5000;
const DEFAULT_SYNC_INTERVAL_MS = 900000;
const RADAR_CACHE_TTL_MS = 300_000;
const RAINVIEWER_PAST_FRAME_LIMIT = 8;
const RAINVIEWER_NOWCAST_FRAME_LIMIT = 3;
const MRMS_FRAME_LIMIT = 10;
const MRMS_WINDOW_MS = 90 * 60 * 1000;
const MRMS_TILE_CACHE_MAX = 250;
const MRMS_TILE_CACHE_TTL_MS = 10 * 60 * 1000;
const MRMS_TIME_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const HOURLY_ITEM_COUNT = 10;
const DAILY_ITEM_COUNT = 7;

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DEMO_HOURLY_TEMPS_F = [68, 70, 71, 72, 71, 69, 66, 64, 62, 61];
const DEMO_HOURLY_CODES = [2, 2, 1, 0, 0, 1, 2, 3, 3, 2];
const DEMO_HOURLY_PRECIP = [10, 10, 5, 0, 0, 5, 10, 15, 15, 10];
const DEMO_DAILY_CODES = [2, 0, 1, 3, 61, 2, 0];
const DEMO_DAILY_HIGHS_F = [71, 73, 70, 66, 62, 68, 72];
const DEMO_DAILY_LOWS_F = [58, 59, 57, 54, 50, 53, 56];
const DEMO_DAILY_PRECIP = [10, 0, 10, 30, 60, 20, 5];

interface WeatherCacheEntry {
  key: string;
  data: WeatherResponse;
  expiresAt: number;
}

interface RadarCacheEntry {
  key: string;
  data: WeatherRadarResponse;
  expiresAt: number;
}

interface MrmsTileCacheEntry {
  buffer: ArrayBuffer;
  contentType: string;
  expiresAt: number;
}

let weatherCache: WeatherCacheEntry | null = null;
let radarCache: RadarCacheEntry | null = null;
const mrmsTileCache = new Map<string, MrmsTileCacheEntry>();

export function clearWeatherCache(): void {
  weatherCache = null;
}

export function clearRadarCache(): void {
  radarCache = null;
}

export function clearMrmsTileCache(): void {
  mrmsTileCache.clear();
}

export interface WeatherConditionInfo {
  condition: WeatherConditionKind;
  conditionLabel: string;
}

export function mapWeatherCode(code: number): WeatherConditionInfo {
  switch (code) {
    case 0:
      return { condition: 'clear', conditionLabel: 'Clear' };
    case 1:
      return { condition: 'partly-cloudy', conditionLabel: 'Mostly Clear' };
    case 2:
      return { condition: 'partly-cloudy', conditionLabel: 'Partly Cloudy' };
    case 3:
      return { condition: 'cloudy', conditionLabel: 'Cloudy' };
    case 45:
      return { condition: 'fog', conditionLabel: 'Fog' };
    case 48:
      return { condition: 'fog', conditionLabel: 'Freezing Fog' };
    case 51:
      return { condition: 'rain', conditionLabel: 'Light Drizzle' };
    case 53:
      return { condition: 'rain', conditionLabel: 'Drizzle' };
    case 55:
      return { condition: 'rain', conditionLabel: 'Heavy Drizzle' };
    case 56:
    case 57:
      return { condition: 'rain', conditionLabel: 'Freezing Drizzle' };
    case 61:
      return { condition: 'rain', conditionLabel: 'Light Rain' };
    case 63:
      return { condition: 'rain', conditionLabel: 'Rain' };
    case 65:
      return { condition: 'rain', conditionLabel: 'Heavy Rain' };
    case 66:
    case 67:
      return { condition: 'rain', conditionLabel: 'Freezing Rain' };
    case 71:
      return { condition: 'snow', conditionLabel: 'Light Snow' };
    case 73:
      return { condition: 'snow', conditionLabel: 'Snow' };
    case 75:
      return { condition: 'snow', conditionLabel: 'Heavy Snow' };
    case 77:
      return { condition: 'snow', conditionLabel: 'Snow Grains' };
    case 80:
      return { condition: 'rain', conditionLabel: 'Light Showers' };
    case 81:
      return { condition: 'rain', conditionLabel: 'Showers' };
    case 82:
      return { condition: 'rain', conditionLabel: 'Heavy Showers' };
    case 85:
      return { condition: 'snow', conditionLabel: 'Snow Showers' };
    case 86:
      return { condition: 'snow', conditionLabel: 'Heavy Snow Showers' };
    case 95:
      return { condition: 'storm', conditionLabel: 'Thunderstorm' };
    case 96:
    case 99:
      return { condition: 'storm', conditionLabel: 'Thunderstorm with Hail' };
    default:
      return { condition: 'cloudy', conditionLabel: 'Cloudy' };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberAt(list: unknown[], index: number, fallback = 0): number {
  return asNumber(list[index]) ?? fallback;
}

function hourKey(time: string): string {
  return time.slice(0, 13);
}

function hourFromTime(time: string): number {
  const parsed = Number.parseInt(time.slice(11, 13), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatHourLabel(time: string, isNow: boolean): string {
  if (isNow) return 'Now';
  const hour = hourFromTime(time);
  if (hour === 0) return '12 AM';
  if (hour === 12) return '12 PM';
  if (hour < 12) return `${hour} AM`;
  return `${hour - 12} PM`;
}

function formatClock(time: string | undefined): string {
  if (!time) return '';
  const match = /T(\d{2}):(\d{2})/.exec(time);
  if (!match) return time;
  const hour = Number.parseInt(match[1] ?? '0', 10);
  const minute = match[2] ?? '00';
  const period = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${minute} ${period}`;
}

function weekdayLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return date;
  const year = Number.parseInt(match[1] ?? '1970', 10);
  const month = Number.parseInt(match[2] ?? '01', 10);
  const day = Number.parseInt(match[3] ?? '01', 10);
  const dateObj = new Date(Date.UTC(year, month - 1, day));
  return WEEKDAY_LABELS[dateObj.getUTCDay()] ?? 'Day';
}

function formatDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localIsoAt(date: Date): string {
  const hour = String(date.getHours()).padStart(2, '0');
  return `${formatDateOnly(date)}T${hour}:00`;
}

function localHourIso(now = new Date()): string {
  return localIsoAt(now);
}

function findCurrentHourIndex(times: string[], currentTime: string | undefined): number {
  if (times.length === 0) return 0;
  const targetKey = currentTime ? hourKey(currentTime) : hourKey(localHourIso());
  const exact = times.findIndex((time) => hourKey(time) === targetKey);
  if (exact >= 0) return exact;
  if (currentTime) {
    const after = times.findIndex((time) => time >= currentTime);
    if (after >= 0) return after;
  }
  return 0;
}

function buildForecastUrl(config: AppConfig): string {
  const params = new URLSearchParams({
    latitude: String(config.weatherLat),
    longitude: String(config.weatherLon),
    current:
      'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure',
    hourly: 'temperature_2m,precipitation_probability,weather_code',
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset',
    temperature_unit: config.weatherUnit,
    wind_speed_unit: 'mph',
    timezone: 'auto',
    forecast_days: '7',
  });
  return `${OPEN_METEO_ENDPOINT}?${params.toString()}`;
}

function isFetchMocked(): boolean {
  const candidate = globalThis.fetch as unknown as { mock?: unknown; _isMockFunction?: unknown };
  return Boolean(candidate && (candidate._isMockFunction === true || candidate.mock !== undefined));
}

function parseForecastPayload(payload: unknown, config: AppConfig): WeatherResponse {
  if (!isObject(payload)) throw new Error('Invalid weather response');

  const current = isObject(payload.current) ? payload.current : {};
  const hourly = isObject(payload.hourly) ? payload.hourly : {};
  const daily = isObject(payload.daily) ? payload.daily : {};

  const hourlyTimes = asArray(hourly.time).map((entry) => asString(entry) ?? '');
  const hourlyTemps = asArray(hourly.temperature_2m);
  const hourlyPrecip = asArray(hourly.precipitation_probability);
  const hourlyCodes = asArray(hourly.weather_code);

  const dailyTimes = asArray(daily.time).map((entry) => asString(entry) ?? '');
  const dailyCodes = asArray(daily.weather_code);
  const dailyMax = asArray(daily.temperature_2m_max);
  const dailyMin = asArray(daily.temperature_2m_min);
  const dailyPrecip = asArray(daily.precipitation_probability_max);
  const dailyUv = asArray(daily.uv_index_max);
  const dailySunrise = asArray(daily.sunrise);
  const dailySunset = asArray(daily.sunset);

  if (hourlyTimes.length === 0 || dailyTimes.length === 0) {
    throw new Error('Incomplete weather response');
  }

  const currentTime = asString(current.time);
  const startIndex = findCurrentHourIndex(hourlyTimes, currentTime);
  const currentCode = asNumber(current.weather_code) ?? numberAt(hourlyCodes, startIndex);
  const currentCondition = mapWeatherCode(currentCode);

  const currentTemp = asNumber(current.temperature_2m) ?? numberAt(hourlyTemps, startIndex);
  const feelsLike = asNumber(current.apparent_temperature) ?? currentTemp;
  const humidity = asNumber(current.relative_humidity_2m) ?? 0;
  const windSpeed = asNumber(current.wind_speed_10m) ?? 0;
  const windDirection = asNumber(current.wind_direction_10m);
  const pressure = asNumber(current.surface_pressure) ?? 1013;
  const precipNow = numberAt(hourlyPrecip, startIndex, numberAt(dailyPrecip, 0, 0));

  const hourlyItems: WeatherHourlyItem[] = [];
  for (let offset = 0; offset < HOURLY_ITEM_COUNT; offset += 1) {
    const index = startIndex + offset;
    const time = hourlyTimes[index];
    if (time === undefined) break;
    const code = numberAt(hourlyCodes, index, currentCode);
    const condition = mapWeatherCode(code);
    hourlyItems.push({
      time,
      label: formatHourLabel(time, offset === 0),
      temperature: Math.round(numberAt(hourlyTemps, index, currentTemp)),
      condition: condition.condition,
      conditionLabel: condition.conditionLabel,
      precipitationProbability: Math.round(numberAt(hourlyPrecip, index, 0)),
    });
  }

  const dailyItems: WeatherDailyItem[] = [];
  for (let index = 0; index < Math.min(DAILY_ITEM_COUNT, dailyTimes.length); index += 1) {
    const date = dailyTimes[index];
    if (date === undefined) break;
    const code = numberAt(dailyCodes, index, currentCode);
    const condition = mapWeatherCode(code);
    dailyItems.push({
      date,
      dayLabel: index === 0 ? 'Today' : weekdayLabel(date),
      condition: condition.condition,
      conditionLabel: condition.conditionLabel,
      tempHigh: Math.round(numberAt(dailyMax, index, currentTemp)),
      tempLow: Math.round(numberAt(dailyMin, index, currentTemp)),
      precipitationProbability: Math.round(numberAt(dailyPrecip, index, 0)),
    });
  }

  const uvIndex = Math.round(numberAt(dailyUv, 0, 0) * 10) / 10;

  return {
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    unit: config.weatherUnit === 'celsius' ? 'C' : 'F',
    demoMode: false,
    lastSyncedAt: new Date().toISOString(),
    current: {
      temperature: Math.round(currentTemp),
      feelsLike: Math.round(feelsLike),
      condition: currentCondition.condition,
      conditionLabel: currentCondition.conditionLabel,
      humidity: Math.round(humidity),
      windSpeed: Math.round(windSpeed),
      windDirectionDeg: windDirection === undefined ? undefined : Math.round(windDirection),
      windUnit: 'mph',
      uvIndex,
      precipitationProbability: Math.round(precipNow),
      pressureHpa: Math.round(pressure),
      sunrise: formatClock(asString(dailySunrise[0])),
      sunset: formatClock(asString(dailySunset[0])),
    },
    hourly: hourlyItems,
    daily: dailyItems,
  };
}

async function fetchLiveForecast(config: AppConfig): Promise<WeatherResponse> {
  const response = await fetch(buildForecastUrl(config), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Open-Meteo request failed with status ${response.status}`);
  }
  const payload: unknown = await response.json();
  return parseForecastPayload(payload, config);
}

function buildDemoWeather(config: AppConfig, errorMessage?: string): WeatherResponse {
  const isCelsius = config.weatherUnit === 'celsius';
  const convert = (fahrenheit: number) =>
    isCelsius ? Math.round(((fahrenheit - 32) * 5) / 9) : fahrenheit;
  const now = new Date();
  const hourBase = new Date(now);
  hourBase.setMinutes(0, 0, 0);

  const hourly: WeatherHourlyItem[] = [];
  for (let offset = 0; offset < HOURLY_ITEM_COUNT; offset += 1) {
    const time = localIsoAt(new Date(hourBase.getTime() + offset * 3600000));
    const code = DEMO_HOURLY_CODES[offset] ?? 2;
    const condition = mapWeatherCode(code);
    hourly.push({
      time,
      label: offset === 0 ? 'Now' : formatHourLabel(time, false),
      temperature: convert(DEMO_HOURLY_TEMPS_F[offset] ?? 68),
      condition: condition.condition,
      conditionLabel: condition.conditionLabel,
      precipitationProbability: DEMO_HOURLY_PRECIP[offset] ?? 10,
    });
  }

  const daily: WeatherDailyItem[] = [];
  const dayBase = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let index = 0; index < DAILY_ITEM_COUNT; index += 1) {
    const dateObj = new Date(dayBase.getFullYear(), dayBase.getMonth(), dayBase.getDate() + index);
    const date = formatDateOnly(dateObj);
    const code = DEMO_DAILY_CODES[index] ?? 2;
    const condition = mapWeatherCode(code);
    daily.push({
      date,
      dayLabel: index === 0 ? 'Today' : weekdayLabel(date),
      condition: condition.condition,
      conditionLabel: condition.conditionLabel,
      tempHigh: convert(DEMO_DAILY_HIGHS_F[index] ?? 70),
      tempLow: convert(DEMO_DAILY_LOWS_F[index] ?? 55),
      precipitationProbability: DEMO_DAILY_PRECIP[index] ?? 10,
    });
  }

  const currentCondition = mapWeatherCode(DEMO_HOURLY_CODES[0] ?? 2);
  const response: WeatherResponse = {
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    unit: isCelsius ? 'C' : 'F',
    demoMode: true,
    lastSyncedAt: new Date().toISOString(),
    current: {
      temperature: convert(68),
      feelsLike: convert(68),
      condition: currentCondition.condition,
      conditionLabel: currentCondition.conditionLabel,
      humidity: 55,
      windSpeed: 8,
      windDirectionDeg: 245,
      windUnit: 'mph',
      uvIndex: 4,
      precipitationProbability: 10,
      pressureHpa: 1015,
      sunrise: '6:45 AM',
      sunset: '5:30 PM',
    },
    hourly,
    daily,
  };
  if (errorMessage) response.error = errorMessage;
  return response;
}

export async function getWeatherForecast(
  config: AppConfig,
  forceRefresh = false,
): Promise<WeatherResponse> {
  const cacheKey = `${config.weatherLat}|${config.weatherLon}|${config.weatherUnit}`;
  const now = Date.now();
  if (
    !forceRefresh &&
    weatherCache &&
    weatherCache.key === cacheKey &&
    weatherCache.expiresAt > now
  ) {
    return weatherCache.data;
  }

  let data: WeatherResponse;
  if (process.env.VITEST && !isFetchMocked()) {
    data = buildDemoWeather(config);
  } else {
    try {
      data = await fetchLiveForecast(config);
    } catch (error) {
      const message =
        error instanceof Error && error.message ? error.message : 'Weather service unavailable';
      data = buildDemoWeather(config, message);
    }
  }

  const ttl =
    config.weatherSyncIntervalMs > 0 ? config.weatherSyncIntervalMs : DEFAULT_SYNC_INTERVAL_MS;
  weatherCache = { key: cacheKey, data, expiresAt: Date.now() + ttl };
  return data;
}

interface RainViewerFrameInput {
  path: string;
  time: number;
}

function formatRadarTimeLabel(time: number): string {
  const date = new Date(time * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  const period = hours >= 12 ? 'PM' : 'AM';
  return `${displayHour}:${minutes} ${period}`;
}

function parseRainViewerFrames(value: unknown): RainViewerFrameInput[] {
  const frames: RainViewerFrameInput[] = [];
  for (const entry of asArray(value)) {
    if (!isObject(entry)) continue;
    const path = asString(entry.path);
    const time = asNumber(entry.time);
    if (!path || time === undefined) continue;
    frames.push({ path, time });
  }
  return frames;
}

function buildRadarFromRainViewer(
  payload: unknown,
  config: AppConfig,
): WeatherRadarResponse | null {
  if (!isObject(payload)) return null;
  const host = (asString(payload.host) ?? 'https://tilecache.rainviewer.com').replace(/\/+$/, '');
  const radar = isObject(payload.radar) ? payload.radar : {};
  const past = parseRainViewerFrames(radar.past).slice(-RAINVIEWER_PAST_FRAME_LIMIT);
  const nowcast = parseRainViewerFrames(radar.nowcast).slice(0, RAINVIEWER_NOWCAST_FRAME_LIMIT);
  if (past.length === 0 && nowcast.length === 0) return null;

  const frames: WeatherRadarFrame[] = [];
  past.forEach((frame, index) => {
    frames.push({
      time: frame.time,
      label:
        index === past.length - 1 ? 'Now' : formatRadarTimeLabel(frame.time),
      tileUrlTemplate: `${host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`,
      isNowcast: false,
    });
  });
  for (const frame of nowcast) {
    frames.push({
      time: frame.time,
      label: formatRadarTimeLabel(frame.time),
      tileUrlTemplate: `${host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`,
      isNowcast: true,
    });
  }

  return {
    source: 'rainviewer',
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    defaultZoom: config.radarDefaultZoom,
    lastSyncedAt: new Date().toISOString(),
    frames,
  };
}

function buildNexradRadar(config: AppConfig, errorMessage?: string): WeatherRadarResponse {
  const response: WeatherRadarResponse = {
    source: 'nexrad',
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    defaultZoom: config.radarDefaultZoom,
    lastSyncedAt: new Date().toISOString(),
    frames: [
      {
        time: Math.floor(Date.now() / 1000),
        label: 'NEXRAD Live',
        tileUrlTemplate: NEXRAD_TILE_URL_TEMPLATE,
        isNowcast: false,
      },
    ],
  };
  if (errorMessage) response.error = errorMessage;
  return response;
}

function buildRadrviewRadar(config: AppConfig): WeatherRadarResponse {
  return {
    source: 'radrview',
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    defaultZoom: config.radarDefaultZoom,
    lastSyncedAt: new Date().toISOString(),
    frames: [
      {
        time: Math.floor(Date.now() / 1000),
        label: 'Live',
        tileUrlTemplate: '/api/weather/radar/radrview/{z}/{x}/{y}.png',
        isNowcast: false,
      },
    ],
  };
}

async function fetchRainViewerRadar(config: AppConfig): Promise<WeatherRadarResponse> {
  const response = await fetch(RAINVIEWER_MAPS_URL, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`RainViewer request failed with status ${response.status}`);
  }
  const payload: unknown = await response.json();
  const radar = buildRadarFromRainViewer(payload, config);
  if (!radar) throw new Error('RainViewer returned no radar frames');
  return radar;
}

export function tileToMercatorBbox(
  z: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const span = (2 * WORLD_HALF) / 2 ** z;
  const minX = -WORLD_HALF + x * span;
  const maxX = minX + span;
  const maxY = WORLD_HALF - y * span;
  const minY = maxY - span;
  return [minX, minY, maxX, maxY];
}

export function parseMrmsCapabilitiesTimes(xml: string): string[] {
  const layerIndex = xml.indexOf(`<Name>${MRMS_LAYER_NAME}</Name>`);
  if (layerIndex < 0) return [];
  const layerSlice = xml.slice(layerIndex);
  const match =
    /<Dimension\b[^>]*\bname=["']time["'][^>]*>([\s\S]*?)<\/Dimension>/i.exec(layerSlice);
  if (!match) return [];
  const raw = match[1] ?? '';
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => MRMS_TIME_RE.test(entry));
}

function isWithinConus(lat: number, lon: number): boolean {
  return lat >= 20 && lat <= 55 && lon >= -130 && lon <= -60;
}

function buildMrmsRadar(config: AppConfig, times: string[]): WeatherRadarResponse | null {
  if (times.length === 0) return null;
  const nowMs = Date.now();
  let recent = times.filter((time) => {
    const parsed = Date.parse(time);
    return Number.isFinite(parsed) && nowMs - parsed <= MRMS_WINDOW_MS;
  });
  if (recent.length === 0) recent = times;
  recent = recent.slice(-24);
  if (recent.length === 0) return null;

  const selected: string[] = [];
  if (recent.length <= MRMS_FRAME_LIMIT) {
    selected.push(...recent);
  } else {
    for (let index = 0; index < MRMS_FRAME_LIMIT; index += 1) {
      const position = Math.round((index * (recent.length - 1)) / (MRMS_FRAME_LIMIT - 1));
      const time = recent[position];
      if (time !== undefined && !selected.includes(time)) selected.push(time);
    }
  }

  const frames: WeatherRadarFrame[] = selected.map((iso, index) => {
    const parsed = Date.parse(iso);
    return {
      time: Number.isFinite(parsed) ? Math.floor(parsed / 1000) : Math.floor(Date.now() / 1000),
      label: index === selected.length - 1 ? 'Now' : formatRadarTimeLabel(Math.floor(parsed / 1000)),
      tileUrlTemplate: `/api/weather/radar/mrms/{z}/{x}/{y}.png?time=${encodeURIComponent(iso)}`,
      isNowcast: false,
    };
  });

  return {
    source: 'mrms',
    locationName: config.weatherLocation,
    latitude: config.weatherLat,
    longitude: config.weatherLon,
    defaultZoom: config.radarDefaultZoom,
    lastSyncedAt: new Date().toISOString(),
    frames,
  };
}

async function fetchMrmsRadar(config: AppConfig): Promise<WeatherRadarResponse> {
  const response = await fetch(MRMS_CAPABILITIES_URL, {
    headers: { 'User-Agent': NOAA_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NOAA MRMS request failed with status ${response.status}`);
  }
  const xml = await response.text();
  const times = parseMrmsCapabilitiesTimes(xml);
  const radar = buildMrmsRadar(config, times);
  if (!radar) throw new Error('NOAA MRMS returned no radar frames');
  return radar;
}

export async function getWeatherRadar(
  config: AppConfig,
  forceRefresh = false,
): Promise<WeatherRadarResponse> {
  const cacheKey = `${config.radrviewUrl}|${config.weatherLat}|${config.weatherLon}|${config.radarDefaultZoom}`;
  const now = Date.now();
  if (
    !forceRefresh &&
    radarCache &&
    radarCache.key === cacheKey &&
    radarCache.expiresAt > now
  ) {
    return radarCache.data;
  }

  let data: WeatherRadarResponse;
  if (config.radrviewUrl) {
    data = buildRadrviewRadar(config);
  } else if (process.env.VITEST && !isFetchMocked()) {
    data = buildNexradRadar(config);
  } else if (isWithinConus(config.weatherLat, config.weatherLon)) {
    try {
      data = await fetchMrmsRadar(config);
    } catch {
      try {
        data = await fetchRainViewerRadar(config);
      } catch (error) {
        const message =
          error instanceof Error && error.message ? error.message : 'Radar service unavailable';
        data = buildNexradRadar(config, message);
      }
    }
  } else {
    try {
      data = await fetchRainViewerRadar(config);
    } catch (error) {
      const message =
        error instanceof Error && error.message ? error.message : 'Radar service unavailable';
      data = buildNexradRadar(config, message);
    }
  }

  radarCache = { key: cacheKey, data, expiresAt: Date.now() + RADAR_CACHE_TTL_MS };
  return data;
}

function isValidTileCoordinate(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

export async function fetchRadrviewTile(
  config: AppConfig,
  z: number,
  x: number,
  y: number,
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  if (!config.radrviewUrl) return null;
  if (!isValidTileCoordinate(z) || !isValidTileCoordinate(x) || !isValidTileCoordinate(y)) {
    return null;
  }

  try {
    const response = await fetch(`${config.radrviewUrl}/tiles/${z}/${x}/${y}.png`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || 'image/png';
    return { buffer, contentType };
  } catch {
    return null;
  }
}

export async function fetchMrmsTile(
  z: number,
  x: number,
  y: number,
  timeIso?: string,
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  if (!Number.isInteger(z) || z < 0 || z > 12) return null;
  const maxIndex = 2 ** z;
  if (!Number.isInteger(x) || x < 0 || x >= maxIndex) return null;
  if (!Number.isInteger(y) || y < 0 || y >= maxIndex) return null;
  if (timeIso !== undefined && !MRMS_TIME_RE.test(timeIso)) return null;

  const cacheKey = `${z}/${x}/${y}/${timeIso || 'latest'}`;
  const now = Date.now();
  const cached = mrmsTileCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  const [minX, minY, maxX, maxY] = tileToMercatorBbox(z, x, y);
  let url =
    `${MRMS_GETMAP_URL}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${MRMS_LAYER_NAME}` +
    `&STYLES=&FORMAT=image%2Fpng&TRANSPARENT=TRUE&CRS=EPSG%3A3857&WIDTH=256&HEIGHT=256` +
    `&BBOX=${minX},${minY},${maxX},${maxY}`;
  if (timeIso !== undefined) {
    url += `&TIME=${encodeURIComponent(timeIso)}`;
  }

  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': NOAA_USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || 'image/png';
    while (mrmsTileCache.size >= MRMS_TILE_CACHE_MAX) {
      const oldestKey = mrmsTileCache.keys().next().value;
      if (oldestKey === undefined) break;
      mrmsTileCache.delete(oldestKey);
    }
    mrmsTileCache.set(cacheKey, {
      buffer,
      contentType,
      expiresAt: Date.now() + MRMS_TILE_CACHE_TTL_MS,
    });
    return { buffer, contentType };
  } catch {
    return null;
  }
}
