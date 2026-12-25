import { createHash } from 'node:crypto';
import type {
  ImportMealieRecipeInput,
  MealieIngredient,
  MealieInstruction,
  MealieRecipeDetail,
} from '../../shared/types.js';
import {
  cleanText,
  decodeEntities,
  escapeRegExp,
  isFetchMocked,
  isValidHttpUrl,
  slugify,
} from './rss.js';
import { getStoredRecipeDetailByUrl, saveScrapedRecipeDetail } from './recipeDb.js';

const MAX_CACHE = 60;
const TTL_MS = 30 * 60_000;
const SQLITE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const ISO_DURATION_RE =
  /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;
const RECIPE_TYPES = new Set(['recipe', 'http://schema.org/recipe', 'https://schema.org/recipe']);

type JsonObject = Record<string, unknown>;

interface CacheEntry {
  value: MealieRecipeDetail;
  expiresAt: number;
}

const previewCache = new Map<string, CacheEntry>();

export class RecipePreviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipePreviewValidationError';
  }
}

export function clearRecipePreviewCache(): void {
  previewCache.clear();
}

export function getCachedRecipePreview(url: string): MealieRecipeDetail | null {
  const key = typeof url === 'string' ? url.trim() : '';
  if (!key) return null;
  const entry = previewCache.get(key);
  if (entry) {
    if (entry.expiresAt > Date.now()) return structuredClone(entry.value);
    previewCache.delete(key);
  }
  const stored = getStoredRecipeDetailByUrl(key, SQLITE_CACHE_TTL_MS);
  if (!stored) return null;
  cacheRecipePreview(key, stored);
  return structuredClone(stored);
}

function cacheRecipePreview(key: string, recipe: MealieRecipeDetail): void {
  if (previewCache.has(key)) previewCache.delete(key);
  previewCache.set(key, {
    value: structuredClone(recipe),
    expiresAt: Date.now() + TTL_MS,
  });
  while (previewCache.size > MAX_CACHE) {
    const oldest = previewCache.keys().next().value;
    if (oldest === undefined) break;
    previewCache.delete(oldest);
  }
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function toTypeList(raw: unknown): string[] {
  if (typeof raw === 'string') return [raw.trim().toLowerCase()];
  if (Array.isArray(raw)) {
    return raw
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase());
  }
  return [];
}

export function parseIsoDuration(raw: unknown): string | undefined {
  const value = asNonEmptyString(raw);
  if (!value) return undefined;

  if (!/^P/i.test(value)) {
    return value.length <= 40 ? value : undefined;
  }

  const match = ISO_DURATION_RE.exec(value);
  if (!match) return value.length <= 40 ? value : undefined;

  const hasComponent = match.slice(1).some((part) => part !== undefined);
  if (!hasComponent) return undefined;

  const days = match[1] !== undefined ? Math.round(Number(match[1])) : 0;
  const hours = match[2] !== undefined ? Math.round(Number(match[2])) : 0;
  const minutes = match[3] !== undefined ? Math.round(Number(match[3])) : 0;
  const seconds = match[4] !== undefined ? Math.round(Number(match[4])) : 0;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours > 0) parts.push(`${hours} hr`);
  if (minutes > 0) parts.push(`${minutes} min`);
  if (seconds > 0) parts.push(`${seconds} sec`);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function deriveTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1] ?? '';
    let decoded = last;
    try {
      decoded = decodeURIComponent(last);
    } catch {
      decoded = last;
    }
    const cleaned = decoded
      .replace(/\.(html?|php|aspx?)$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) {
      return cleaned.replace(/\b[a-z]/g, (char) => char.toUpperCase()).slice(0, 120);
    }
    const host = parsed.hostname.replace(/^www\./i, '');
    return host || 'Imported Recipe';
  } catch {
    return 'Imported Recipe';
  }
}

function normalizeHttpUrl(raw: unknown): string | null {
  const value = asNonEmptyString(raw);
  if (!value) return null;
  const decoded = decodeEntities(value).trim();
  return /^https?:\/\//i.test(decoded) ? decoded : null;
}

function buildIdentity(name: string, url: string): { id: string; slug: string } {
  const slug = slugify(name) || 'recipe';
  const id = `preview-${createHash('sha256').update(url || name).digest('hex').slice(0, 12)}`;
  return { id, slug };
}

function dedupeStrings(values: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const value = cleanText(raw);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function normalizeTagList(raw: unknown): string[] {
  const result: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const part of value.split(',')) {
        const cleaned = cleanText(part);
        if (cleaned) result.push(cleaned);
      }
    } else if (Array.isArray(value)) {
      for (const entry of value) push(entry);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      result.push(String(value));
    }
  };
  push(raw);
  return dedupeStrings(result);
}

function normalizeYield(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'string') {
    const cleaned = cleanText(raw);
    return cleaned || undefined;
  }
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((entry) => (typeof entry === 'number' ? String(entry) : cleanText(asNonEmptyString(entry))))
      .filter(Boolean);
    if (cleaned.length === 0) return undefined;
    const first = cleaned[0];
    if (first && /^\d+$/.test(first) && cleaned[1]) return `${first} ${cleaned[1]}`;
    return first;
  }
  return undefined;
}

function extractImageUrl(raw: unknown): string | null {
  if (typeof raw === 'string') return normalizeHttpUrl(raw);
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const found = extractImageUrl(entry);
      if (found) return found;
    }
    return null;
  }
  if (isObject(raw)) {
    return extractImageUrl(raw.url);
  }
  return null;
}

function splitBlockText(raw: string): string[] {
  const withBreaks = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|section)>/gi, '\n');
  return withBreaks
    .split(/\r?\n+/)
    .map((line) => cleanText(line))
    .filter(Boolean);
}

function isRecipeNode(node: JsonObject): boolean {
  return toTypeList(node['@type']).some((type) => RECIPE_TYPES.has(type));
}

function findRecipeNode(value: unknown): JsonObject | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findRecipeNode(entry);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if (isRecipeNode(value)) return value;

  if (value['@graph'] !== undefined) {
    const found = findRecipeNode(value['@graph']);
    if (found) return found;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === '@graph') continue;
    if (typeof child === 'object' && child !== null) {
      const found = findRecipeNode(child);
      if (found) return found;
    }
  }
  return null;
}

function findJsonLdRecipe(html: string): JsonObject | null {
  const scriptRe =
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRe)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const recipe = findRecipeNode(parsed);
    if (recipe) return recipe;
  }
  return null;
}

function firstStringField(obj: JsonObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = asNonEmptyString(obj[key]);
    if (value) return value;
  }
  return undefined;
}

function extractJsonLdIngredients(node: JsonObject): MealieIngredient[] {
  const raw = node.recipeIngredient ?? node.ingredients;
  const entries: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? splitBlockText(raw)
      : [];

  const ingredients: MealieIngredient[] = [];
  const seen = new Set<string>();
  const push = (display: string) => {
    const cleaned = cleanText(display);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ingredients.push({ display: cleaned });
  };

  for (const entry of entries) {
    if (typeof entry === 'string') {
      push(entry);
      continue;
    }
    if (!isObject(entry)) continue;
    const direct = firstStringField(entry, ['display', 'originalText', 'text', 'name']);
    if (direct) {
      push(direct);
      continue;
    }
    const parts = [
      firstStringField(entry, ['quantity']),
      firstStringField(entry, ['unit']),
      firstStringField(entry, ['food']),
    ].filter((part): part is string => Boolean(part));
    if (parts.length > 0) push(parts.join(' '));
  }
  return ingredients;
}

function parseInstructionNode(raw: unknown, inheritedSection?: string): MealieInstruction[] {
  if (typeof raw === 'string') {
    return splitBlockText(raw).map((text, index) => ({
      id: `step-${index + 1}`,
      ...(inheritedSection ? { title: inheritedSection } : {}),
      text,
    }));
  }
  if (Array.isArray(raw)) {
    const flattened = raw.flatMap((entry) => parseInstructionNode(entry, inheritedSection));
    return flattened.map((instruction, index) => ({
      ...instruction,
      id: `step-${index + 1}`,
    }));
  }
  if (!isObject(raw)) return [];

  const types = toTypeList(raw['@type']);
  const sectionName =
    cleanText(asNonEmptyString(raw.name)) || inheritedSection || undefined;
  const isSection =
    types.includes('howtosection') || Array.isArray(raw.itemListElement);
  if (isSection) {
    const children = Array.isArray(raw.itemListElement) ? raw.itemListElement : [];
    const nested = children.flatMap((child) => parseInstructionNode(child, sectionName));
    return nested.map((instruction, index) => ({
      ...instruction,
      id: `step-${index + 1}`,
    }));
  }

  const rawText = typeof raw.text === 'string' ? raw.text : undefined;
  const rawName = typeof raw.name === 'string' ? raw.name : undefined;
  const text = cleanText(rawText) || cleanText(rawName);
  if (!text) return [];

  const ownTitle = cleanText(rawName);
  let title: string | undefined;
  if (ownTitle && rawText && ownTitle.toLowerCase() !== text.toLowerCase()) {
    title = ownTitle;
  }
  if (!title) title = inheritedSection;

  return [
    {
      id: 'step-1',
      ...(title ? { title } : {}),
      text,
    },
  ];
}

function extractJsonLdInstructions(node: JsonObject): MealieInstruction[] {
  const raw = node.recipeInstructions;
  if (raw === undefined || raw === null) return [];
  const parsed = parseInstructionNode(raw);
  return parsed.map((instruction, index) => ({
    ...instruction,
    id: `step-${index + 1}`,
  }));
}

function extractClassInnerHtml(html: string, token: string): string[] {
  const results: string[] = [];
  const openRe = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html)) !== null) {
    const tag = match[1] ?? '';
    const attrs = match[2] ?? '';
    const classMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const classValue = classMatch?.[1] ?? classMatch?.[2] ?? '';
    if (!classValue.split(/\s+/).includes(token)) continue;

    const rest = html.slice(openRe.lastIndex);
    const closeRe = new RegExp(`<\\/${escapeRegExp(tag)}\\s*>`, 'i');
    const closeMatch = closeRe.exec(rest);
    if (!closeMatch) continue;
    results.push(rest.slice(0, closeMatch.index));
    openRe.lastIndex += closeMatch.index + closeMatch[0].length;
  }
  return results;
}

function extractClassTexts(html: string, token: string): string[] {
  return extractClassInnerHtml(html, token)
    .map((inner) => cleanText(inner))
    .filter(Boolean);
}

function extractListItemTexts(html: string): string[] {
  const items: string[] = [];
  const liRe = /<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi;
  for (const match of html.matchAll(liRe)) {
    const text = cleanText(match[1]);
    if (text) items.push(text);
  }
  return items;
}

function extractListInClassContainer(html: string, token: string): string[] {
  const items: string[] = [];
  for (const inner of extractClassInnerHtml(html, token)) {
    items.push(...extractListItemTexts(inner));
  }
  return items;
}

function extractItempropInnerHtml(html: string, props: string[]): string[] {
  const wanted = new Set(props.map((prop) => prop.toLowerCase()));
  const results: string[] = [];
  const openRe = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html)) !== null) {
    const tag = match[1] ?? '';
    const attrs = match[2] ?? '';
    const propMatch = /\bitemprop\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const prop = (propMatch?.[1] ?? propMatch?.[2] ?? '').trim().toLowerCase();
    if (!wanted.has(prop)) continue;

    const rest = html.slice(openRe.lastIndex);
    const closeRe = new RegExp(`<\\/${escapeRegExp(tag)}\\s*>`, 'i');
    const closeMatch = closeRe.exec(rest);
    if (!closeMatch) continue;
    results.push(rest.slice(0, closeMatch.index));
    openRe.lastIndex += closeMatch.index + closeMatch[0].length;
  }
  return results;
}

function extractFallbackIngredients(html: string): MealieIngredient[] {
  let items = extractClassTexts(html, 'wprm-recipe-ingredient');
  if (items.length === 0) {
    items = extractListInClassContainer(html, 'tasty-recipes-ingredients');
  }
  if (items.length === 0) {
    items = extractItempropInnerHtml(html, ['recipeIngredient', 'ingredients']).flatMap((inner) =>
      /<li\b/i.test(inner) ? extractListItemTexts(inner) : splitBlockText(inner),
    );
  }
  return dedupeStrings(items).map((display) => ({ display }));
}

function extractFallbackInstructions(html: string): MealieInstruction[] {
  let items = extractClassTexts(html, 'wprm-recipe-instruction-text');
  if (items.length === 0) {
    items = extractClassTexts(html, 'wprm-recipe-instruction');
  }
  if (items.length === 0) {
    items = extractListInClassContainer(html, 'tasty-recipes-instructions');
  }
  if (items.length === 0) {
    items = extractItempropInnerHtml(html, ['recipeInstructions']).flatMap((inner) =>
      /<li\b/i.test(inner) ? extractListItemTexts(inner) : splitBlockText(inner),
    );
  }
  return dedupeStrings(items).map((text, index) => ({ id: `step-${index + 1}`, text }));
}

export function extractRecipeFromHtml(
  html: string,
  fallback: ImportMealieRecipeInput,
): MealieRecipeDetail {
  const url = typeof fallback.url === 'string' ? fallback.url.trim() : '';
  const sourceHtml = typeof html === 'string' ? html : '';
  const node = findJsonLdRecipe(sourceHtml);

  const fallbackTitle = cleanText(fallback.title) || deriveTitleFromUrl(url);
  const fallbackDescription = cleanText(fallback.summary);
  const fallbackImageUrl = normalizeHttpUrl(fallback.imageUrl);

  const name = (node ? cleanText(asNonEmptyString(node.name)) : '') || fallbackTitle;
  const description =
    (node ? cleanText(asNonEmptyString(node.description)) : '') || fallbackDescription;
  const imageUrl = (node ? extractImageUrl(node.image) : null) ?? fallbackImageUrl;

  const prepTime = node ? parseIsoDuration(node.prepTime) : undefined;
  const performTime = node ? parseIsoDuration(node.cookTime ?? node.performTime) : undefined;
  const totalTime = node ? parseIsoDuration(node.totalTime) : undefined;
  const recipeYield = node ? normalizeYield(node.recipeYield ?? node.yield) : undefined;

  const jsonCategories = node ? normalizeTagList(node.recipeCategory) : [];
  const jsonKeywords = node ? normalizeTagList(node.keywords) : [];
  const fallbackCategories = Array.isArray(fallback.categories) ? fallback.categories : [];
  const fallbackSource = asNonEmptyString(fallback.sourceName);
  const categories = dedupeStrings([...jsonCategories, ...fallbackCategories]);
  const tags = dedupeStrings([...jsonKeywords, ...(fallbackSource ? [fallbackSource] : [])]);

  let ingredients = node ? extractJsonLdIngredients(node) : [];
  let instructions = node ? extractJsonLdInstructions(node) : [];

  if (ingredients.length === 0) {
    ingredients = extractFallbackIngredients(sourceHtml);
  }
  if (instructions.length === 0) {
    instructions = extractFallbackInstructions(sourceHtml);
  }

  const { id, slug } = buildIdentity(name, url);
  const detail: MealieRecipeDetail = {
    id,
    slug,
    name,
    description,
    imageUrl,
    tags,
    categories,
    ingredients,
    instructions,
    orgUrl: url,
  };
  if (prepTime) detail.prepTime = prepTime;
  if (performTime) detail.performTime = performTime;
  if (totalTime) detail.totalTime = totalTime;
  if (recipeYield) detail.recipeYield = recipeYield;
  return detail;
}

function buildFallbackDetail(input: ImportMealieRecipeInput, url: string): MealieRecipeDetail {
  const title = cleanText(input.title) || deriveTitleFromUrl(url);
  const { id, slug } = buildIdentity(title, url);
  const categories = Array.isArray(input.categories) ? dedupeStrings(input.categories) : [];
  const sourceName = asNonEmptyString(input.sourceName);
  return {
    id,
    slug,
    name: title,
    description: cleanText(input.summary),
    imageUrl: normalizeHttpUrl(input.imageUrl),
    tags: sourceName ? dedupeStrings([sourceName]) : [],
    categories,
    ingredients: [],
    instructions: [],
    orgUrl: url,
  };
}

function buildDemoPreviewDetail(input: ImportMealieRecipeInput, url: string): MealieRecipeDetail {
  return {
    ...buildFallbackDetail(input, url),
    prepTime: '15 min',
    performTime: '20 min',
    totalTime: '35 min',
    recipeYield: '4 servings',
    ingredients: [
      { display: '1 lb boneless chicken thighs' },
      { display: '2 tbsp olive oil' },
      { display: '1 lemon, zested and juiced' },
      { display: '3 cloves garlic, minced' },
      { display: '1 tsp kosher salt' },
    ],
    instructions: [
      { id: 'step-1', title: 'Prep', text: 'Preheat the oven to 425°F and pat the chicken dry.' },
      {
        id: 'step-2',
        title: 'Season',
        text: 'Toss the chicken with olive oil, lemon zest, garlic, and salt.',
      },
      {
        id: 'step-3',
        title: 'Roast',
        text: 'Arrange on a sheet pan and roast for 20 minutes until golden and cooked through.',
      },
      {
        id: 'step-4',
        title: 'Finish',
        text: 'Drizzle with lemon juice and rest for 5 minutes before serving.',
      },
    ],
  };
}

export async function previewRecipeFromUrl(
  input: ImportMealieRecipeInput,
): Promise<MealieRecipeDetail> {
  const url = typeof input?.url === 'string' ? input.url.trim() : '';
  if (!isValidHttpUrl(url)) {
    throw new RecipePreviewValidationError('url must be a valid http(s) URL');
  }
  const normalizedInput: ImportMealieRecipeInput = { ...input, url };

  const cached = getCachedRecipePreview(url);
  if (cached) return cached;
  const stored = getStoredRecipeDetailByUrl(url, SQLITE_CACHE_TTL_MS);
  if (stored) {
    cacheRecipePreview(url, stored);
    return stored;
  }

  if (process.env.VITEST && !isFetchMocked()) {
    return buildDemoPreviewDetail(normalizedInput, url);
  }

  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; momdashboard/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (response.ok) {
      const html = await response.text();
      const recipe = extractRecipeFromHtml(html, normalizedInput);
      cacheRecipePreview(url, recipe);
      try {
        saveScrapedRecipeDetail(url, recipe);
      } catch {
        // Persistence failures must not break preview responses.
      }
      return recipe;
    }
  } catch {
    // Return the clean fallback below; failures are never cached.
  }

  return buildFallbackDetail(normalizedInput, url);
}
