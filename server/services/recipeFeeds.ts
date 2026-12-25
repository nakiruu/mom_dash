import type {
  RecipeBackfillResponse,
  RecipeFeedItem,
  RecipeFeedResponse,
  RecipeFeedSource,
} from '../../shared/types.js';
import {
  queryRecipeFeedItems,
  resetRecipeDb,
  upsertRecipeFeedItems,
} from './recipeDb.js';
import { getKioskStore, updateKioskStore } from './kioskStore.js';
import { isFetchMocked, isValidHttpUrl, parseRssFeedItems, slugify } from './rss.js';

const CACHE_TTL_MS = 300_000;
const FETCH_TIMEOUT_MS = 7000;

interface RecipeSourceCacheEntry {
  url: string;
  expiresAt: number;
}

const lastSyncMap = new Map<string, RecipeSourceCacheEntry>();

export function clearRecipeFeedCache(resetDb = false): void {
  lastSyncMap.clear();
  if (resetDb) resetRecipeDb();
}

export function getRecipeSources(): RecipeFeedSource[] {
  return (getKioskStore().recipeSources ?? []).map((source) => ({ ...source }));
}

export function toggleRecipeSource(id: string): RecipeFeedSource | null {
  const existing = getKioskStore().recipeSources?.find((source) => source.id === id);
  if (!existing) return null;

  const updated: RecipeFeedSource = { ...existing, enabled: !existing.enabled };
  updateKioskStore((store) => {
    store.recipeSources = (store.recipeSources ?? []).map((source) =>
      source.id === id ? { ...source, enabled: !source.enabled } : source,
    );
  });
  return updated;
}

export function addCustomRecipeSource(name: string, url: string): RecipeFeedSource {
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName) throw new Error('Recipe source name is required');
  if (!isValidHttpUrl(trimmedUrl)) throw new Error('Recipe source URL must be http(s)');

  const existingIds = new Set((getKioskStore().recipeSources ?? []).map((source) => source.id));
  const baseId = `custom-${slugify(trimmedName)}`;
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }

  const source: RecipeFeedSource = {
    id,
    name: trimmedName,
    url: trimmedUrl,
    enabled: true,
    builtIn: false,
  };

  updateKioskStore((store) => {
    store.recipeSources = [...(store.recipeSources ?? []), source];
  });
  return source;
}

export function deleteRecipeSource(id: string): boolean {
  const existing = getKioskStore().recipeSources?.find((source) => source.id === id);
  if (!existing || existing.builtIn) return false;

  const removed = updateKioskStore((store) => {
    const current = store.recipeSources ?? [];
    const next = current.filter((source) => source.id !== id);
    store.recipeSources = next;
    return next.length !== current.length;
  });
  if (removed) lastSyncMap.delete(id);
  return removed;
}

const DEMO_RECIPE_TEMPLATES: Array<{
  title: string;
  summary: string;
  categories: string[];
}> = [
  {
    title: 'Crispy Sheet-Pan Lemon Chicken',
    summary:
      'Golden roasted chicken thighs with baby potatoes, lemon slices, and plenty of garlic.',
    categories: ['Dinner', 'Chicken', 'Quick'],
  },
  {
    title: 'Creamy Tomato Rigatoni',
    summary:
      'A weeknight pasta tossed in a silky tomato cream sauce with parmesan and fresh basil.',
    categories: ['Dinner', 'Pasta', 'Quick'],
  },
  {
    title: 'Roasted Vegetable Grain Bowls',
    summary:
      'Colorful roasted vegetables over fluffy quinoa with a bright lemon tahini dressing.',
    categories: ['Healthy', 'Dinner'],
  },
  {
    title: 'Crispy Chicken Street Tacos',
    summary:
      'Spiced chicken tucked into warm tortillas with crunchy slaw and lime crema.',
    categories: ['Dinner', 'Chicken', 'Quick'],
  },
  {
    title: 'White Bean and Kale Soup',
    summary:
      'A cozy, hearty soup simmered with cannellini beans, tender kale, and rosemary.',
    categories: ['Healthy', 'Dinner'],
  },
  {
    title: 'One-Bowl Chocolate Chip Cookies',
    summary:
      'Brown butter chocolate chip cookies with crisp edges and soft, gooey centers.',
    categories: ['Baking', 'Dessert'],
  },
  {
    title: 'Herby Butter Pasta with Peas',
    summary:
      'Springy pasta coated in lemon butter with sweet peas, herbs, and pecorino.',
    categories: ['Pasta', 'Dinner', 'Quick'],
  },
  {
    title: 'Gooey Cinnamon Rolls',
    summary:
      'Soft homemade cinnamon rolls topped with a generous drizzle of vanilla icing.',
    categories: ['Baking', 'Breakfast'],
  },
  {
    title: 'Sticky Honey Garlic Chicken',
    summary:
      'Seared chicken glazed in a sticky sweet-and-savory honey garlic sauce.',
    categories: ['Chicken', 'Dinner', 'Quick'],
  },
];

function buildDemoRecipeItems(sources: RecipeFeedSource[], nowMs: number): RecipeFeedItem[] {
  const items: RecipeFeedItem[] = [];
  let templateIndex = 0;
  for (const source of sources) {
    for (let item = 0; item < 3; item += 1) {
      const template = DEMO_RECIPE_TEMPLATES[templateIndex % DEMO_RECIPE_TEMPLATES.length];
      templateIndex += 1;
      if (!template) continue;
      const publishedMs = nowMs - templateIndex * 43 * 60_000;
      items.push({
        id: `demo:${source.id}:${item}`,
        sourceId: source.id,
        sourceName: source.name,
        title: template.title,
        summary: template.summary,
        link: `https://example.com/${source.id}/recipes/${item + 1}`,
        publishedAt: new Date(publishedMs).toISOString(),
        imageUrl: null,
        categories: [...template.categories],
      });
    }
  }
  return items;
}

function mapParsedFeedItems(source: RecipeFeedSource, xml: string): RecipeFeedItem[] {
  return parseRssFeedItems(xml, source.id).map((item) => ({
    id: item.id,
    sourceId: source.id,
    sourceName: source.name,
    title: item.title,
    summary: item.summary,
    link: item.link,
    publishedAt: item.publishedAt,
    imageUrl: item.imageUrl,
    categories: item.categories,
  }));
}

export interface RecipeFeedQueryOptions {
  sourceId?: string;
  query?: string;
  tags?: string[];
  limit?: number;
}

export async function getRecipeFeed(
  forceRefresh = false,
  options?: RecipeFeedQueryOptions,
): Promise<RecipeFeedResponse> {
  const sources = getRecipeSources();
  const enabled = sources.filter((source) => source.enabled);
  const enabledIds = enabled.map((source) => source.id);
  const nowMs = Date.now();
  const lastSyncedAt = new Date(nowMs).toISOString();

  if (process.env.VITEST && !isFetchMocked()) {
    const demo = buildDemoRecipeItems(enabled, nowMs);
    if (demo.length > 0) upsertRecipeFeedItems(demo);
    const { items, totalArchived } = queryRecipeFeedItems({
      sourceIds: enabledIds,
      sourceId: options?.sourceId,
      query: options?.query,
      tags: options?.tags,
      limit: options?.limit,
    });
    return {
      sources,
      items,
      totalArchived,
      lastSyncedAt,
    };
  }

  const errors: string[] = [];

  await Promise.all(
    enabled.map(async (source) => {
      const cached = lastSyncMap.get(source.id);
      if (!forceRefresh && cached && cached.url === source.url && cached.expiresAt > nowMs) {
        return;
      }

      try {
        const response = await fetch(source.url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { 'User-Agent': 'momdashboard/1.0' },
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const xml = await response.text();
        upsertRecipeFeedItems(mapParsedFeedItems(source, xml));
        lastSyncMap.set(source.id, {
          url: source.url,
          expiresAt: nowMs + CACHE_TTL_MS,
        });
      } catch (error) {
        errors.push(
          `${source.name}: ${error instanceof Error ? error.message : 'Failed to fetch feed'}`,
        );
      }
    }),
  );

  const { items, totalArchived } = queryRecipeFeedItems({
    sourceIds: enabledIds,
    sourceId: options?.sourceId,
    query: options?.query,
    tags: options?.tags,
    limit: options?.limit,
  });

  return {
    sources,
    items,
    totalArchived,
    lastSyncedAt,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
  };
}

export async function backfillRecipeSources(maxPages = 3): Promise<RecipeBackfillResponse> {
  const sources = getRecipeSources();
  const enabled = sources.filter((source) => source.enabled);
  const enabledIds = enabled.map((source) => source.id);
  const pages = Math.max(0, Math.floor(Number.isFinite(maxPages) ? maxPages : 0));
  const errors: string[] = [];
  let added = 0;
  let sourcesSynced = 0;

  if (!process.env.VITEST || isFetchMocked()) {
    for (const source of enabled) {
      let syncedSource = false;
      for (let page = 2; page <= pages + 1; page += 1) {
        let pageUrl: string;
        try {
          const url = new URL(source.url);
          url.searchParams.set('paged', String(page));
          pageUrl = url.toString();
        } catch {
          errors.push(`${source.name}: Invalid feed URL`);
          break;
        }

        try {
          const response = await fetch(pageUrl, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            headers: { 'User-Agent': 'momdashboard/1.0' },
          });
          if (!response.ok) {
            errors.push(`${source.name}: HTTP ${response.status}`);
            break;
          }
          syncedSource = true;
          const xml = await response.text();
          const parsed = mapParsedFeedItems(source, xml);
          if (parsed.length === 0) break;
          const newlyAdded = upsertRecipeFeedItems(parsed);
          added += newlyAdded;
          if (newlyAdded === 0) break;
        } catch (error) {
          errors.push(
            `${source.name}: ${error instanceof Error ? error.message : 'Failed to fetch feed'}`,
          );
          break;
        }
      }
      if (syncedSource) sourcesSynced += 1;
    }
  }

  const { totalArchived } = queryRecipeFeedItems({ sourceIds: enabledIds, limit: 1 });
  return {
    added,
    totalArchived,
    sourcesSynced,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
  };
}
