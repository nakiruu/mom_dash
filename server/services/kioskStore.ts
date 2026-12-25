import fs from 'node:fs';
import path from 'node:path';
import type {
  CalendarEventItem,
  MealieMealPlanItem,
  MealieRecipeDetail,
  NewsSource,
  RecipeFeedSource,
} from '../../shared/types.js';

export const DEFAULT_NEWS_SOURCES: NewsSource[] = [
  {
    id: 'fox',
    name: 'Fox News',
    url: 'https://feeds.feedburner.com/foxnews/latest',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'axios',
    name: 'Axios',
    url: 'https://api.axios.com/feed/top/',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'npr',
    name: 'NPR News',
    url: 'https://feeds.npr.org/1001/rss.xml',
    enabled: false,
    builtIn: true,
  },
  {
    id: 'bbc',
    name: 'BBC World',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    enabled: false,
    builtIn: true,
  },
  {
    id: 'espn-nfl',
    name: 'ESPN NFL',
    url: 'https://www.espn.com/espn/rss/nfl/news',
    enabled: false,
    builtIn: true,
  },
];

export const DEFAULT_RECIPE_SOURCES: RecipeFeedSource[] = [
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
];

export interface KioskStoreData {
  localEvents: CalendarEventItem[];
  eventOverrides: Record<string, Partial<CalendarEventItem>>;
  deletedEventIds: string[];
  localMealPlans: MealieMealPlanItem[];
  newsSources?: NewsSource[];
  recipeSources?: RecipeFeedSource[];
  localRecipes?: MealieRecipeDetail[];
}

interface FeedSourceLike {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  builtIn?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneDefaults<T extends FeedSourceLike>(defaults: T[]): T[] {
  return defaults.map((source) => ({ ...source }));
}

function normalizeFeedSources<T extends FeedSourceLike>(defaults: T[], raw: unknown): T[] {
  const merged = cloneDefaults(defaults);
  if (!Array.isArray(raw)) return merged;

  for (const defaultSource of merged) {
    const saved = raw.find(
      (item): item is Record<string, unknown> =>
        isRecord(item) && item.id === defaultSource.id,
    );
    if (saved && typeof saved.enabled === 'boolean') {
      defaultSource.enabled = saved.enabled;
    }
  }

  const seen = new Set(merged.map((source) => source.id));
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || item.id === '' || seen.has(item.id)) continue;
    if (typeof item.name !== 'string' || item.name.trim() === '') continue;
    if (typeof item.url !== 'string' || item.url.trim() === '') continue;
    if (item.builtIn === true) continue;
    seen.add(item.id);
    merged.push({
      id: item.id,
      name: item.name.trim(),
      url: item.url.trim(),
      enabled: item.enabled !== false,
      builtIn: false,
    } as T);
  }
  return merged;
}

function createEmptyStore(): KioskStoreData {
  return {
    localEvents: [],
    eventOverrides: {},
    deletedEventIds: [],
    localMealPlans: [],
    newsSources: cloneDefaults(DEFAULT_NEWS_SOURCES),
    recipeSources: cloneDefaults(DEFAULT_RECIPE_SOURCES),
    localRecipes: [],
  };
}

let memoryStore: KioskStoreData = createEmptyStore();

function isMemoryMode(): boolean {
  return Boolean(process.env.VITEST) && !process.env.KIOSK_STORE_PATH;
}

export function getKioskStorePath(): string {
  const override = process.env.KIOSK_STORE_PATH;
  if (typeof override === 'string' && override.trim() !== '') {
    return path.resolve(override.trim());
  }
  return path.resolve(process.cwd(), 'data/kiosk-store.json');
}

function normalizeStore(raw: unknown): KioskStoreData {
  const store = createEmptyStore();
  if (!isRecord(raw)) return store;

  if (Array.isArray(raw.localEvents)) {
    store.localEvents = raw.localEvents.filter(
      (item): item is CalendarEventItem => isRecord(item) && typeof item.id === 'string',
    );
  }

  if (isRecord(raw.eventOverrides)) {
    const overrides: Record<string, Partial<CalendarEventItem>> = {};
    for (const [key, value] of Object.entries(raw.eventOverrides)) {
      if (isRecord(value)) overrides[key] = value as Partial<CalendarEventItem>;
    }
    store.eventOverrides = overrides;
  }

  if (Array.isArray(raw.deletedEventIds)) {
    const seen = new Set<string>();
    for (const value of raw.deletedEventIds) {
      if (typeof value === 'string' && value !== '' && !seen.has(value)) {
        seen.add(value);
        store.deletedEventIds.push(value);
      }
    }
  }

  if (Array.isArray(raw.localMealPlans)) {
    store.localMealPlans = raw.localMealPlans.filter(
      (item): item is MealieMealPlanItem => isRecord(item) && typeof item.id === 'string',
    );
  }

  store.newsSources = normalizeFeedSources(DEFAULT_NEWS_SOURCES, raw.newsSources);
  store.recipeSources = normalizeFeedSources(DEFAULT_RECIPE_SOURCES, raw.recipeSources);

  if (Array.isArray(raw.localRecipes)) {
    store.localRecipes = raw.localRecipes.filter(
      (item): item is MealieRecipeDetail =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.slug === 'string' &&
        typeof item.name === 'string',
    );
  }

  return store;
}

export function getKioskStore(): KioskStoreData {
  if (isMemoryMode()) return memoryStore;

  const filePath = getKioskStorePath();
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return normalizeStore(JSON.parse(raw) as unknown);
  } catch {
    return createEmptyStore();
  }
}

export function saveKioskStore(data: KioskStoreData): void {
  const normalized = normalizeStore(data);
  if (isMemoryMode()) {
    memoryStore = normalized;
    return;
  }

  const filePath = getKioskStorePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
}

export function updateKioskStore<T>(mutator: (data: KioskStoreData) => T): T {
  const store = getKioskStore();
  const result = mutator(store);
  saveKioskStore(store);
  return result;
}

export function resetKioskStore(): void {
  memoryStore = createEmptyStore();
}
