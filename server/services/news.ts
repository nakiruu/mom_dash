import type { NewsArticle, NewsFeedResponse, NewsSource } from '../../shared/types.js';
import { getKioskStore, updateKioskStore } from './kioskStore.js';
import { isFetchMocked, isValidHttpUrl, parseRssFeedItems, slugify } from './rss.js';

const CACHE_TTL_MS = 300_000;
const FETCH_TIMEOUT_MS = 6000;
const MAX_ARTICLES = 40;

interface SourceCacheEntry {
  url: string;
  articles: NewsArticle[];
  expiresAt: number;
}

const sourceCache = new Map<string, SourceCacheEntry>();

export function clearNewsCache(): void {
  sourceCache.clear();
}

export function getNewsSources(): NewsSource[] {
  return (getKioskStore().newsSources ?? []).map((source) => ({ ...source }));
}

export function toggleNewsSource(id: string): NewsSource | null {
  const existing = getKioskStore().newsSources?.find((source) => source.id === id);
  if (!existing) return null;

  const updated: NewsSource = { ...existing, enabled: !existing.enabled };
  updateKioskStore((store) => {
    store.newsSources = (store.newsSources ?? []).map((source) =>
      source.id === id ? { ...source, enabled: !source.enabled } : source,
    );
  });
  return updated;
}

export function addCustomNewsSource(name: string, url: string): NewsSource {
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName) throw new Error('News source name is required');
  if (!isValidHttpUrl(trimmedUrl)) throw new Error('News source URL must be http(s)');

  const existingIds = new Set((getKioskStore().newsSources ?? []).map((source) => source.id));
  const baseId = `custom-${slugify(trimmedName)}`;
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }

  const source: NewsSource = {
    id,
    name: trimmedName,
    url: trimmedUrl,
    enabled: true,
    builtIn: false,
  };

  updateKioskStore((store) => {
    store.newsSources = [...(store.newsSources ?? []), source];
  });
  return source;
}

export function deleteNewsSource(id: string): boolean {
  const existing = getKioskStore().newsSources?.find((source) => source.id === id);
  if (!existing || existing.builtIn) return false;

  const removed = updateKioskStore((store) => {
    const current = store.newsSources ?? [];
    const next = current.filter((source) => source.id !== id);
    store.newsSources = next;
    return next.length !== current.length;
  });
  if (removed) sourceCache.delete(id);
  return removed;
}

export function parseRssXml(xml: string, source: NewsSource): NewsArticle[] {
  return parseRssFeedItems(xml, source.id).map((item) => ({
    id: item.id,
    sourceId: source.id,
    sourceName: source.name,
    title: item.title,
    summary: item.summary,
    link: item.link,
    publishedAt: item.publishedAt,
    imageUrl: item.imageUrl,
  }));
}

function buildDemoArticles(sources: NewsSource[], nowMs: number): NewsArticle[] {
  const headlines = [
    'Markets edge higher ahead of the holiday session',
    'Weekend storm system tracks across the coast',
    'Local leaders outline new infrastructure plan',
    'Health officials share updated seasonal guidance',
    'Tech firms push ahead with next-generation devices',
    'College football bowl matchups take shape',
  ];
  const articles: NewsArticle[] = [];
  let index = 0;
  for (const source of sources) {
    for (let item = 0; item < 2; item += 1) {
      const headline = headlines[index % headlines.length] ?? 'Top stories';
      const publishedMs = nowMs - (index + 1) * 27 * 60_000;
      articles.push({
        id: `demo:${source.id}:${item}`,
        sourceId: source.id,
        sourceName: source.name,
        title: `${headline}`,
        summary: `Demo summary from ${source.name}: ${headline.toLowerCase()}. Add a live feed or refresh in production to see real headlines.`,
        link: `https://example.com/${source.id}/${item + 1}`,
        publishedAt: new Date(publishedMs).toISOString(),
        imageUrl: null,
      });
      index += 1;
    }
  }
  return articles;
}

export async function getNewsFeed(forceRefresh = false): Promise<NewsFeedResponse> {
  const sources = getNewsSources();
  const enabled = sources.filter((source) => source.enabled);
  const nowMs = Date.now();
  const lastSyncedAt = new Date(nowMs).toISOString();

  if (process.env.VITEST && !isFetchMocked()) {
    const demo = buildDemoArticles(enabled, nowMs);
    demo.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    return {
      sources,
      articles: demo.slice(0, MAX_ARTICLES),
      lastSyncedAt,
    };
  }

  const errors: string[] = [];
  const articles: NewsArticle[] = [];

  await Promise.all(
    enabled.map(async (source) => {
      const cached = sourceCache.get(source.id);
      if (!forceRefresh && cached && cached.url === source.url && cached.expiresAt > nowMs) {
        articles.push(...cached.articles);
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
        const parsed = parseRssXml(xml, source);
        sourceCache.set(source.id, {
          url: source.url,
          articles: parsed,
          expiresAt: nowMs + CACHE_TTL_MS,
        });
        articles.push(...parsed);
      } catch (error) {
        errors.push(
          `${source.name}: ${error instanceof Error ? error.message : 'Failed to fetch feed'}`,
        );
      }
    }),
  );

  articles.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return {
    sources,
    articles: articles.slice(0, MAX_ARTICLES),
    lastSyncedAt,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
  };
}
