import { createHash } from 'node:crypto';

export interface ParsedRssItem {
  id: string;
  title: string;
  link: string;
  summary: string;
  publishedAt: string;
  imageUrl: string | null;
  categories: string[];
}

const SUMMARY_MAX_LENGTH = 260;
const MAX_CATEGORIES = 8;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  quot: '"',
  lt: '<',
  gt: '>',
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  copy: '(c)',
  reg: '(R)',
  trade: '(TM)',
  frac12: '1/2',
  frac14: '1/4',
  frac34: '3/4',
  frac13: '1/3',
  frac23: '2/3',
  frac18: '1/8',
  frac38: '3/8',
  frac58: '5/8',
  frac78: '7/8',
  deg: '°',
  times: 'x',
};

export function unwrapCdata(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named ?? match;
  });
}

export function cleanText(raw: string | undefined): string {
  if (!raw) return '';
  let text = unwrapCdata(raw);
  text = text.replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/<[^>]*>/g, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractTagContent(block: string, tagNames: string[]): string | undefined {
  for (const tag of tagNames) {
    const escaped = escapeRegExp(tag);
    const pattern = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = pattern.exec(block);
    if (match && match[1] !== undefined) return match[1];
  }
  return undefined;
}

function getAttr(attrs: string, name: string): string | undefined {
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = pattern.exec(attrs);
  if (!match) return undefined;
  return match[1] ?? match[2];
}

export function extractLink(block: string): string {
  const atomLinkRe = /<link\b([^>]*?)\/?>/gi;
  let fallbackHref = '';
  for (const match of block.matchAll(atomLinkRe)) {
    const attrs = match[1] ?? '';
    const href = getAttr(attrs, 'href');
    if (!href) continue;
    const rel = getAttr(attrs, 'rel');
    if (rel && rel.toLowerCase() !== 'alternate') {
      if (!fallbackHref) fallbackHref = href;
      continue;
    }
    return decodeEntities(href).trim();
  }

  const rssLink = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
  if (rssLink?.[1]) {
    const text = cleanText(rssLink[1]);
    if (text) return text;
  }
  return decodeEntities(fallbackHref).trim();
}

function isTinyTrackingImage(url: string): boolean {
  if (/(?:^|[/_.-])(?:1x1|pixel|spacer|tracker|tracking|beacon)(?:[/_.-]|$)/i.test(url)) {
    return true;
  }
  return /(?:feeds\.feedburner\.com|feedproxy\.google\.com)\/~[r4]\//i.test(url);
}

function extractFirstContentImage(block: string): string | null {
  const raw = extractTagContent(block, ['content:encoded', 'description', 'summary']);
  if (!raw) return null;
  const html = unwrapCdata(raw);
  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = match[1] ?? '';
    const width = getAttr(attrs, 'width');
    const height = getAttr(attrs, 'height');
    if (width?.trim() === '1' || height?.trim() === '1') continue;
    const src = getAttr(attrs, 'src');
    if (!src) continue;
    const cleaned = decodeEntities(src).trim();
    if (!cleaned || !/^https?:\/\//i.test(cleaned)) continue;
    if (isTinyTrackingImage(cleaned)) continue;
    return cleaned;
  }
  return null;
}

export function extractImageUrl(block: string): string | null {
  const patterns = [
    /<media:thumbnail\b([^>]*)>/i,
    /<media:content\b([^>]*)>/i,
    /<enclosure\b([^>]*)>/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(block);
    if (!match) continue;
    const url = getAttr(match[1] ?? '', 'url');
    if (url) {
      const cleaned = decodeEntities(url).trim();
      if (cleaned) return cleaned;
    }
  }
  return extractFirstContentImage(block);
}

export function extractCategories(block: string): string[] {
  const categories: string[] = [];
  const seen = new Set<string>();
  const categoryRe = /<category\b([^>]*?)(?:\/>|>([\s\S]*?)<\/category\s*>)/gi;
  for (const match of block.matchAll(categoryRe)) {
    if (categories.length >= MAX_CATEGORIES) break;
    const attrs = match[1] ?? '';
    const term = getAttr(attrs, 'term');
    const value = cleanText(term ?? match[2]);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    categories.push(value);
  }
  return categories;
}

function truncateSummary(value: string): string {
  if (value.length <= SUMMARY_MAX_LENGTH) return value;
  return `${value.slice(0, SUMMARY_MAX_LENGTH - 3).trimEnd()}...`;
}

export function parseRssFeedItems(xml: string, sourceId: string): ParsedRssItem[] {
  if (typeof xml !== 'string' || xml.trim() === '') return [];

  const blocks: string[] = [];
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    if (match[1]) blocks.push(match[1]);
  }
  if (blocks.length === 0) {
    for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
      if (match[1]) blocks.push(match[1]);
    }
  }

  const items: ParsedRssItem[] = [];
  for (const block of blocks) {
    const title = cleanText(extractTagContent(block, ['title']));
    const link = extractLink(block);
    if (!title && !link) continue;

    const summaryRaw = extractTagContent(block, [
      'description',
      'summary',
      'content:encoded',
      'content',
    ]);
    const summary = truncateSummary(cleanText(summaryRaw));
    const dateRaw = cleanText(
      extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']),
    );
    const parsedMs = dateRaw ? Date.parse(dateRaw) : Number.NaN;
    const publishedAt = Number.isFinite(parsedMs)
      ? new Date(parsedMs).toISOString()
      : new Date().toISOString();
    const imageUrl = extractImageUrl(block);
    const categories = extractCategories(block);
    const hash = createHash('sha256')
      .update(`${sourceId}:${link || title}`)
      .digest('hex')
      .slice(0, 16);

    items.push({
      id: `${sourceId}:${hash}`,
      title: title || '(Untitled)',
      link,
      summary,
      publishedAt,
      imageUrl,
      categories,
    });
  }

  return items;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'feed';
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isFetchMocked(): boolean {
  const candidate = globalThis.fetch as unknown as { mock?: unknown; _isMockFunction?: unknown };
  return Boolean(candidate && (candidate._isMockFunction === true || candidate.mock !== undefined));
}
