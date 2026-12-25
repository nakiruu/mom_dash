import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  MealieIngredient,
  MealieInstruction,
  MealieRecipeDetail,
  RecipeFeedItem,
} from '../../shared/types.js';
import { slugify } from './rss.js';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS recipe_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL UNIQUE,
  published_at TEXT NOT NULL,
  image_url TEXT,
  categories_json TEXT NOT NULL DEFAULT '[]',
  prep_time TEXT,
  perform_time TEXT,
  total_time TEXT,
  recipe_yield TEXT,
  ingredients_json TEXT,
  instructions_json TEXT,
  scraped_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipe_items_source_published
  ON recipe_items (source_id, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_recipe_items_published
  ON recipe_items (published_at DESC);
CREATE TABLE IF NOT EXISTS recipe_tags (
  recipe_id TEXT NOT NULL REFERENCES recipe_items(id) ON DELETE CASCADE,
  tag_key TEXT NOT NULL,
  tag_label TEXT NOT NULL,
  PRIMARY KEY (recipe_id, tag_key)
);
CREATE INDEX IF NOT EXISTS idx_recipe_tags_key ON recipe_tags (tag_key);
CREATE VIRTUAL TABLE IF NOT EXISTS recipe_fts USING fts5(
  recipe_id UNINDEXED,
  title,
  summary,
  source_name,
  tags_text,
  ingredients_text
);
`;

let db: DatabaseSync | null = null;
let openPath: string | null = null;

function resolveDbPath(): string {
  const explicit = process.env.RECIPE_DB_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  if (process.env.VITEST) return ':memory:';
  return path.resolve(process.cwd(), 'data/recipe-discovery.sqlite');
}

function getDb(): DatabaseSync {
  const desired = resolveDbPath();
  if (db && openPath === desired) return db;
  if (db) {
    try {
      db.close();
    } catch {
      // Ignore close failures while switching paths.
    }
    db = null;
    openPath = null;
  }
  if (desired !== ':memory:') {
    fs.mkdirSync(path.dirname(desired), { recursive: true });
  }
  const instance = new DatabaseSync(desired);
  if (desired !== ':memory:') {
    instance.exec('PRAGMA journal_mode = WAL;');
  }
  instance.exec('PRAGMA synchronous = NORMAL;');
  instance.exec('PRAGMA temp_store = MEMORY;');
  instance.exec('PRAGMA cache_size = -4000;');
  instance.exec('PRAGMA foreign_keys = ON;');
  instance.exec(SCHEMA_SQL);
  db = instance;
  openPath = desired;
  return instance;
}

export function resetRecipeDb(): void {
  const instance = getDb();
  instance.exec('DELETE FROM recipe_fts; DELETE FROM recipe_tags; DELETE FROM recipe_items;');
}

export function closeRecipeDb(): void {
  if (db) {
    try {
      db.close();
    } catch {
      // Ignore close failures.
    }
  }
  db = null;
  openPath = null;
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function dedupeLabels(values: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const label = raw.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}

function syncRecipeTags(instance: DatabaseSync, recipeId: string, labels: string[]): void {
  const insert = instance.prepare(
    'INSERT OR IGNORE INTO recipe_tags (recipe_id, tag_key, tag_label) VALUES (?, ?, ?)',
  );
  for (const raw of labels) {
    const label = raw.trim();
    if (!label) continue;
    insert.run(recipeId, label.toLowerCase(), label);
  }
}

function syncRecipeFts(instance: DatabaseSync, recipeId: string): void {
  const row = instance
    .prepare(
      'SELECT id, title, summary, source_name, ingredients_json FROM recipe_items WHERE id = ?',
    )
    .get(recipeId) as unknown as
    | {
        id: string;
        title: string;
        summary: string;
        source_name: string;
        ingredients_json: string | null;
      }
    | undefined;

  instance.prepare('DELETE FROM recipe_fts WHERE recipe_id = ?').run(recipeId);
  if (!row) return;

  const tagRows = instance
    .prepare('SELECT tag_label FROM recipe_tags WHERE recipe_id = ? ORDER BY rowid')
    .all(recipeId) as unknown as Array<{ tag_label: string }>;
  const tagsText = tagRows.map((entry) => entry.tag_label).join(' ');

  let ingredientsText = '';
  if (row.ingredients_json) {
    try {
      const parsed = JSON.parse(row.ingredients_json) as unknown;
      if (Array.isArray(parsed)) {
        ingredientsText = parsed
          .map((entry) => {
            if (typeof entry === 'string') return entry;
            if (entry && typeof entry === 'object') {
              const display = (entry as { display?: unknown }).display;
              if (typeof display === 'string') return display;
            }
            return '';
          })
          .filter(Boolean)
          .join(' ');
      }
    } catch {
      ingredientsText = '';
    }
  }

  instance
    .prepare(
      `INSERT INTO recipe_fts (recipe_id, title, summary, source_name, tags_text, ingredients_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(recipeId, row.title, row.summary, row.source_name, tagsText, ingredientsText);
}

export function upsertRecipeFeedItems(items: RecipeFeedItem[]): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const instance = getDb();
  const now = new Date().toISOString();
  let inserted = 0;

  const selectId = instance.prepare('SELECT id FROM recipe_items WHERE link = ?');
  const upsert = instance.prepare(`
    INSERT INTO recipe_items (
      id, source_id, source_name, title, summary, link, published_at, image_url,
      categories_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(link) DO UPDATE SET
      source_id = excluded.source_id,
      source_name = excluded.source_name,
      title = excluded.title,
      summary = excluded.summary,
      published_at = excluded.published_at,
      image_url = COALESCE(excluded.image_url, recipe_items.image_url),
      categories_json = excluded.categories_json,
      updated_at = excluded.updated_at
  `);

  instance.exec('BEGIN');
  try {
    for (const item of items) {
      const existing = selectId.get(item.link) as unknown as { id: string } | undefined;
      if (!existing) inserted += 1;
      upsert.run(
        item.id,
        item.sourceId,
        item.sourceName,
        item.title,
        item.summary ?? '',
        item.link,
        item.publishedAt,
        item.imageUrl ?? null,
        JSON.stringify(Array.isArray(item.categories) ? item.categories : []),
        now,
        now,
      );
      const saved = selectId.get(item.link) as unknown as { id: string } | undefined;
      if (!saved) continue;
      syncRecipeTags(instance, saved.id, Array.isArray(item.categories) ? item.categories : []);
      syncRecipeFts(instance, saved.id);
    }
    instance.exec('COMMIT');
  } catch (error) {
    instance.exec('ROLLBACK');
    throw error;
  }
  return inserted;
}

export function saveScrapedRecipeDetail(url: string, detail: MealieRecipeDetail): void {
  const link = typeof url === 'string' ? url.trim() : '';
  if (!link || !detail) return;
  const instance = getDb();
  const existing = instance
    .prepare('SELECT id, categories_json FROM recipe_items WHERE link = ?')
    .get(link) as unknown as { id: string; categories_json: string } | undefined;
  if (!existing) return;

  const now = new Date().toISOString();
  const ingredients = Array.isArray(detail.ingredients) ? detail.ingredients : [];
  const instructions = Array.isArray(detail.instructions) ? detail.instructions : [];
  const detailCategories = Array.isArray(detail.categories) ? detail.categories : [];
  const detailTags = Array.isArray(detail.tags) ? detail.tags : [];
  const mergedCategories = dedupeLabels([
    ...parseStringArray(existing.categories_json),
    ...detailCategories,
  ]);

  instance.exec('BEGIN');
  try {
    instance
      .prepare(
        `UPDATE recipe_items SET
          prep_time = COALESCE(?, prep_time),
          perform_time = COALESCE(?, perform_time),
          total_time = COALESCE(?, total_time),
          recipe_yield = COALESCE(?, recipe_yield),
          ingredients_json = ?,
          instructions_json = ?,
          scraped_at = ?,
          updated_at = ?,
          categories_json = ?,
          image_url = COALESCE(NULLIF(image_url, ''), ?),
          summary = CASE WHEN summary = '' THEN ? ELSE summary END
        WHERE id = ?`,
      )
      .run(
        detail.prepTime ?? null,
        detail.performTime ?? null,
        detail.totalTime ?? null,
        detail.recipeYield ?? null,
        JSON.stringify(ingredients),
        JSON.stringify(instructions),
        now,
        now,
        JSON.stringify(mergedCategories),
        detail.imageUrl ?? null,
        detail.description ?? '',
        existing.id,
      );
    syncRecipeTags(instance, existing.id, [...detailTags, ...detailCategories]);
    syncRecipeFts(instance, existing.id);
    instance.exec('COMMIT');
  } catch (error) {
    instance.exec('ROLLBACK');
    throw error;
  }
}

export function getStoredRecipeDetailByUrl(
  url: string,
  maxAgeMs: number,
): MealieRecipeDetail | null {
  const link = typeof url === 'string' ? url.trim() : '';
  if (!link) return null;
  const instance = getDb();
  const row = instance
    .prepare(
      `SELECT id, title, summary, image_url, categories_json, prep_time, perform_time,
              total_time, recipe_yield, ingredients_json, instructions_json, scraped_at
       FROM recipe_items WHERE link = ?`,
    )
    .get(link) as unknown as
    | {
        id: string;
        title: string;
        summary: string;
        image_url: string | null;
        categories_json: string;
        prep_time: string | null;
        perform_time: string | null;
        total_time: string | null;
        recipe_yield: string | null;
        ingredients_json: string | null;
        instructions_json: string | null;
        scraped_at: string | null;
      }
    | undefined;
  if (!row) return null;
  if (!row.scraped_at || !row.ingredients_json || !row.instructions_json) return null;
  const scrapedMs = Date.parse(row.scraped_at);
  if (!Number.isFinite(scrapedMs)) return null;
  if (!(Date.now() - scrapedMs < maxAgeMs)) return null;

  let ingredients: MealieIngredient[];
  let instructions: MealieInstruction[];
  try {
    const parsedIngredients = JSON.parse(row.ingredients_json) as unknown;
    const parsedInstructions = JSON.parse(row.instructions_json) as unknown;
    if (!Array.isArray(parsedIngredients) || !Array.isArray(parsedInstructions)) return null;
    ingredients = parsedIngredients.filter(
      (entry): entry is MealieIngredient =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { display?: unknown }).display === 'string',
    );
    instructions = parsedInstructions.filter(
      (entry): entry is MealieInstruction =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { text?: unknown }).text === 'string',
    );
  } catch {
    return null;
  }

  const categories = dedupeLabels(parseStringArray(row.categories_json));
  const categoryKeys = new Set(categories.map((category) => category.toLowerCase()));
  const tagRows = instance
    .prepare('SELECT tag_label FROM recipe_tags WHERE recipe_id = ? ORDER BY rowid')
    .all(row.id) as unknown as Array<{ tag_label: string }>;
  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (const entry of tagRows) {
    const label = entry.tag_label.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (categoryKeys.has(key) || seenTags.has(key)) continue;
    seenTags.add(key);
    tags.push(label);
  }

  const name = row.title;
  const detail: MealieRecipeDetail = {
    id: `preview-${createHash('sha256').update(link).digest('hex').slice(0, 12)}`,
    slug: slugify(name) || 'recipe',
    name,
    description: row.summary ?? '',
    imageUrl: row.image_url ?? null,
    tags,
    categories,
    ingredients,
    instructions,
    orgUrl: link,
  };
  if (row.prep_time) detail.prepTime = row.prep_time;
  if (row.perform_time) detail.performTime = row.perform_time;
  if (row.total_time) detail.totalTime = row.total_time;
  if (row.recipe_yield) detail.recipeYield = row.recipe_yield;
  return detail;
}

export interface QueryRecipeFeedOptions {
  sourceIds: string[];
  sourceId?: string;
  query?: string;
  tags?: string[];
  limit?: number;
}

export interface QueryRecipeFeedResult {
  items: RecipeFeedItem[];
  totalArchived: number;
}

interface RecipeItemRow {
  id: string;
  source_id: string;
  source_name: string;
  title: string;
  summary: string;
  link: string;
  published_at: string;
  image_url: string | null;
  categories_json: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function queryRecipeFeedItems(options: QueryRecipeFeedOptions): QueryRecipeFeedResult {
  const instance = getDb();
  const sourceIds = Array.from(
    new Set((Array.isArray(options.sourceIds) ? options.sourceIds : []).filter(Boolean)),
  );
  if (sourceIds.length === 0) return { items: [], totalArchived: 0 };

  const sourcePlaceholders = sourceIds.map(() => '?').join(', ');
  const countRow = instance
    .prepare(`SELECT COUNT(*) AS count FROM recipe_items WHERE source_id IN (${sourcePlaceholders})`)
    .get(...sourceIds) as unknown as { count: number | bigint } | undefined;
  const totalArchived = Number(countRow?.count ?? 0);

  const rawLimit =
    typeof options.limit === 'number' && Number.isFinite(options.limit)
      ? Math.floor(options.limit)
      : 150;
  const limit = Math.min(300, Math.max(1, rawLimit));

  const baseWhere = [`source_id IN (${sourcePlaceholders})`];
  const baseParams: Array<string | number> = [...sourceIds];

  const sourceId = typeof options.sourceId === 'string' ? options.sourceId.trim() : '';
  if (sourceId) {
    baseWhere.push('source_id = ?');
    baseParams.push(sourceId);
  }

  const tagKeys = Array.from(
    new Set(
      (Array.isArray(options.tags) ? options.tags : [])
        .map((tag) => (typeof tag === 'string' ? tag.trim().toLowerCase() : ''))
        .filter(Boolean),
    ),
  );
  for (const tagKey of tagKeys) {
    baseWhere.push(
      'EXISTS (SELECT 1 FROM recipe_tags rt WHERE rt.recipe_id = recipe_items.id AND rt.tag_key = ?)',
    );
    baseParams.push(tagKey);
  }

  const trimmedQuery = typeof options.query === 'string' ? options.query.trim() : '';
  const tokens = trimmedQuery.match(/[a-z0-9]+/gi) ?? [];

  const selectColumns = `id, source_id, source_name, title, summary, link, published_at,
    image_url, categories_json`;

  const run = (useFts: boolean): RecipeItemRow[] => {
    const where = [...baseWhere];
    const params = [...baseParams];
    if (trimmedQuery) {
      if (useFts && tokens.length > 0) {
        const matchExpr = tokens.map((token) => `"${token}"*`).join(' AND ');
        where.push(
          'recipe_items.id IN (SELECT recipe_id FROM recipe_fts WHERE recipe_fts MATCH ?)',
        );
        params.push(matchExpr);
      } else {
        const pattern = `%${escapeLike(trimmedQuery)}%`;
        where.push(
          `(recipe_items.title LIKE ? ESCAPE '\\'
            OR recipe_items.summary LIKE ? ESCAPE '\\'
            OR recipe_items.source_name LIKE ? ESCAPE '\\'
            OR recipe_items.ingredients_json LIKE ? ESCAPE '\\'
            OR EXISTS (
              SELECT 1 FROM recipe_tags lt
              WHERE lt.recipe_id = recipe_items.id AND lt.tag_label LIKE ? ESCAPE '\\'
            ))`,
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }
    }
    const sql = `SELECT ${selectColumns} FROM recipe_items
      WHERE ${where.join(' AND ')}
      ORDER BY published_at DESC
      LIMIT ?`;
    return instance.prepare(sql).all(...params, limit) as unknown as RecipeItemRow[];
  };

  let rows: RecipeItemRow[];
  if (trimmedQuery && tokens.length > 0) {
    try {
      rows = run(true);
    } catch {
      rows = run(false);
    }
  } else {
    rows = run(false);
  }

  const tagStmt = instance.prepare(
    'SELECT tag_label FROM recipe_tags WHERE recipe_id = ? ORDER BY rowid',
  );
  const items: RecipeFeedItem[] = rows.map((row) => {
    const tagRows = tagStmt.all(row.id) as unknown as Array<{ tag_label: string }>;
    const categories = dedupeLabels([
      ...parseStringArray(row.categories_json),
      ...tagRows.map((entry) => entry.tag_label),
    ]);
    return {
      id: row.id,
      sourceId: row.source_id,
      sourceName: row.source_name,
      title: row.title,
      summary: row.summary,
      link: row.link,
      publishedAt: row.published_at,
      imageUrl: row.image_url ?? null,
      categories,
    };
  });

  return { items, totalArchived };
}
