export interface FilterableRecipeItem {
  title: string;
  summary: string;
  tags: string[];
  categories: string[];
}

export interface FilterOptionDef {
  id: string;
  label: string;
  keywords: string[];
}

export interface FilterGroupDef {
  id: string;
  title: string;
  options: FilterOptionDef[];
}

export interface FilterOptionView {
  id: string;
  optionId: string;
  label: string;
  count: number;
}

export interface FilterGroupView {
  id: string;
  title: string;
  options: FilterOptionView[];
}

export const OTHER_GROUP_ID = 'other';
export const OTHER_GROUP_TITLE = 'More Tags';
export const OTHER_GROUP_LIMIT = 16;

export const FILTER_GROUPS: FilterGroupDef[] = [
  {
    id: 'meat',
    title: 'Meat & Seafood',
    options: [
      { id: 'chicken', label: 'Chicken', keywords: ['chicken'] },
      {
        id: 'beef',
        label: 'Beef',
        keywords: ['beef', 'steak', 'brisket', 'ground beef', 'short rib'],
      },
      {
        id: 'pork',
        label: 'Pork',
        keywords: ['pork', 'bacon', 'ham', 'carnitas', 'prosciutto'],
      },
      { id: 'turkey', label: 'Turkey', keywords: ['turkey'] },
      { id: 'sausage', label: 'Sausage', keywords: ['sausage', 'sausages'] },
      {
        id: 'seafood',
        label: 'Seafood',
        keywords: ['seafood', 'salmon', 'shrimp', 'fish', 'tuna', 'cod', 'crab', 'scallop'],
      },
    ],
  },
  {
    id: 'meal',
    title: 'Meal',
    options: [
      { id: 'breakfast', label: 'Breakfast', keywords: ['breakfast', 'brunch'] },
      { id: 'lunch', label: 'Lunch', keywords: ['lunch'] },
      { id: 'dinner', label: 'Dinner', keywords: ['dinner'] },
      { id: 'appetizer', label: 'Appetizer', keywords: ['appetizer', 'starter', 'dip'] },
      { id: 'side-dish', label: 'Side Dish', keywords: ['side', 'side dish', 'sides'] },
      { id: 'snack', label: 'Snack', keywords: ['snack', 'snacks'] },
    ],
  },
  {
    id: 'dish',
    title: 'Dish',
    options: [
      {
        id: 'pasta',
        label: 'Pasta',
        keywords: ['pasta', 'noodle', 'spaghetti', 'rigatoni', 'lasagna', 'macaroni'],
      },
      {
        id: 'soup-stew',
        label: 'Soup & Stew',
        keywords: ['soup', 'stew', 'chili', 'chowder'],
      },
      { id: 'salad', label: 'Salad', keywords: ['salad'] },
      {
        id: 'tacos-mexican',
        label: 'Tacos & Mexican',
        keywords: ['taco', 'tacos', 'enchilada', 'quesadilla', 'burrito'],
      },
      {
        id: 'bowl-grain',
        label: 'Bowl & Grain',
        keywords: ['bowl', 'bowls', 'quinoa', 'rice', 'risotto'],
      },
      {
        id: 'sandwich-pizza',
        label: 'Sandwich & Pizza',
        keywords: ['sandwich', 'burger', 'pizza', 'flatbread'],
      },
    ],
  },
  {
    id: 'method',
    title: 'Time & Method',
    options: [
      {
        id: 'quick',
        label: 'Quick',
        keywords: ['quick', 'weeknight', '15 min', '20 min', '25 min', '30 min', 'easy'],
      },
      {
        id: 'one-pan-pot',
        label: 'One Pan / Pot',
        keywords: [
          'one pan',
          'one-pan',
          'one pot',
          'one-pot',
          'one bowl',
          'one-bowl',
          'skillet',
        ],
      },
      { id: 'sheet-pan', label: 'Sheet Pan', keywords: ['sheet pan', 'sheet-pan'] },
      {
        id: 'slow-cooker',
        label: 'Slow Cooker',
        keywords: ['slow cooker', 'crockpot', 'crock-pot'],
      },
      { id: 'air-fryer', label: 'Air Fryer', keywords: ['air fryer', 'air-fryer'] },
      { id: 'grill', label: 'Grill', keywords: ['grill', 'grilled', 'bbq'] },
    ],
  },
  {
    id: 'dietary',
    title: 'Baking & Dietary',
    options: [
      {
        id: 'baking',
        label: 'Baking',
        keywords: ['baking', 'bread', 'cookies', 'cake', 'pie', 'muffins', 'rolls'],
      },
      {
        id: 'dessert',
        label: 'Dessert',
        keywords: ['dessert', 'sweet', 'chocolate', 'cookies', 'cake', 'brownies'],
      },
      { id: 'healthy', label: 'Healthy', keywords: ['healthy', 'light', 'low calorie'] },
      { id: 'vegetarian', label: 'Vegetarian', keywords: ['vegetarian', 'meatless'] },
      { id: 'vegan', label: 'Vegan', keywords: ['vegan', 'plant-based'] },
      { id: 'gluten-free', label: 'Gluten-Free', keywords: ['gluten-free', 'gluten free'] },
      {
        id: 'kid-friendly',
        label: 'Kid Friendly',
        keywords: ['kid friendly', 'kid-friendly', 'family favorite'],
      },
    ],
  },
];

interface KeywordMatcher {
  wholeWord: string[];
  exact: Set<string>;
}

interface NormalizedItem {
  rawLabels: string[];
  haystack: string;
  labelSet: Set<string>;
}

const keywordRegexCache = new Map<string, RegExp>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatchesText(keyword: string, text: string): boolean {
  const key = keyword.trim().toLowerCase();
  if (!key) return false;
  let regex = keywordRegexCache.get(key);
  if (!regex) {
    regex = new RegExp(`(^|[^a-z0-9])${escapeRegExp(key)}(?=$|[^a-z0-9])`, 'i');
    keywordRegexCache.set(key, regex);
  }
  return regex.test(text);
}

function makeMatcher(label: string, keywords: string[], aliases: string[] = []): KeywordMatcher {
  const wholeWord = Array.from(
    new Set(
      [label, ...keywords]
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value.length > 0),
    ),
  );
  const exact = new Set<string>(wholeWord);
  for (const alias of aliases) {
    const trimmed = alias.trim().toLowerCase();
    if (trimmed) exact.add(trimmed);
  }
  return { wholeWord, exact };
}

const curatedMatchers = new Map<string, KeywordMatcher>();

function filterIdFor(groupId: string, optionId: string): string {
  return `${groupId}:${optionId}`;
}

function getCuratedMatcher(group: FilterGroupDef, option: FilterOptionDef): KeywordMatcher {
  const id = filterIdFor(group.id, option.id);
  const cached = curatedMatchers.get(id);
  if (cached) return cached;
  const matcher = makeMatcher(option.label, option.keywords, [option.id]);
  curatedMatchers.set(id, matcher);
  return matcher;
}

const curatedMatcherList: KeywordMatcher[] = FILTER_GROUPS.flatMap((group) =>
  group.options.map((option) => getCuratedMatcher(group, option)),
);

const fallbackMatchers = new Map<string, KeywordMatcher>();

function getFallbackMatcher(optionId: string): KeywordMatcher {
  const cached = fallbackMatchers.get(optionId);
  if (cached) return cached;
  const label = optionId.replace(/-/g, ' ');
  const matcher = makeMatcher(label, [label, optionId]);
  fallbackMatchers.set(optionId, matcher);
  return matcher;
}

function getMatcherForFilter(categoryId: string, optionId: string): KeywordMatcher {
  if (categoryId !== OTHER_GROUP_ID) {
    const group = FILTER_GROUPS.find((candidate) => candidate.id === categoryId);
    const option = group?.options.find((candidate) => candidate.id === optionId);
    if (group && option) return getCuratedMatcher(group, option);
  }
  return getFallbackMatcher(optionId);
}

function normalizeItem(item: FilterableRecipeItem): NormalizedItem {
  const rawLabels: string[] = [];
  const labelSet = new Set<string>();
  for (const value of [...item.tags, ...item.categories]) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    rawLabels.push(trimmed);
    labelSet.add(trimmed.toLowerCase());
  }
  const haystack = [item.title, item.summary, ...item.tags, ...item.categories]
    .join(' ')
    .toLowerCase();
  return { rawLabels, haystack, labelSet };
}

function matcherMatchesItem(norm: NormalizedItem, matcher: KeywordMatcher): boolean {
  for (const label of norm.labelSet) {
    if (matcher.exact.has(label)) return true;
  }
  for (const keyword of matcher.wholeWord) {
    if (keywordMatchesText(keyword, norm.haystack)) return true;
  }
  return false;
}

function isLabelCoveredByCurated(label: string): boolean {
  const lower = label.trim().toLowerCase();
  if (!lower) return true;
  for (const matcher of curatedMatcherList) {
    if (matcher.exact.has(lower)) return true;
    for (const keyword of matcher.wholeWord) {
      if (keywordMatchesText(keyword, lower)) return true;
    }
  }
  return false;
}

export function buildFilterGroups(items: FilterableRecipeItem[]): FilterGroupView[] {
  const normalized = items.map(normalizeItem);

  const groups: FilterGroupView[] = FILTER_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    options: group.options.map((option) => {
      const matcher = getCuratedMatcher(group, option);
      const count = normalized.reduce(
        (total, norm) => total + (matcherMatchesItem(norm, matcher) ? 1 : 0),
        0,
      );
      return {
        id: filterIdFor(group.id, option.id),
        optionId: option.id,
        label: option.label,
        count,
      };
    }),
  }));

  const otherCounts = new Map<string, { label: string; count: number }>();
  for (const norm of normalized) {
    const seenInItem = new Set<string>();
    for (const raw of norm.rawLabels) {
      const key = raw.toLowerCase();
      if (seenInItem.has(key)) continue;
      seenInItem.add(key);
      if (isLabelCoveredByCurated(raw)) continue;
      const existing = otherCounts.get(key);
      if (existing) existing.count += 1;
      else otherCounts.set(key, { label: raw, count: 1 });
    }
  }

  const otherOptions: FilterOptionView[] = Array.from(otherCounts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, OTHER_GROUP_LIMIT)
    .map((entry) => ({
      id: `${OTHER_GROUP_ID}:${entry.label}`,
      optionId: entry.label,
      label: entry.label,
      count: entry.count,
    }));

  if (otherOptions.length > 0) {
    groups.push({
      id: OTHER_GROUP_ID,
      title: OTHER_GROUP_TITLE,
      options: otherOptions,
    });
  }

  return groups;
}

export function matchesSelectedFilters(
  item: FilterableRecipeItem,
  selectedFilterIds: string[],
  _groups?: FilterGroupView[],
): boolean {
  if (selectedFilterIds.length === 0) return true;
  const norm = normalizeItem(item);

  const byCategory = new Map<string, string[]>();
  for (const id of selectedFilterIds) {
    const separator = id.indexOf(':');
    const categoryId = separator === -1 ? OTHER_GROUP_ID : id.slice(0, separator);
    const optionId = separator === -1 ? id : id.slice(separator + 1);
    const existing = byCategory.get(categoryId);
    if (existing) existing.push(optionId);
    else byCategory.set(categoryId, [optionId]);
  }

  for (const [categoryId, optionIds] of byCategory) {
    let categoryMatched = false;
    for (const optionId of optionIds) {
      const matcher = getMatcherForFilter(categoryId, optionId);
      if (matcherMatchesItem(norm, matcher)) {
        categoryMatched = true;
        break;
      }
    }
    if (!categoryMatched) return false;
  }

  return true;
}

export function resolveFilterLabel(filterId: string): string {
  const separator = filterId.indexOf(':');
  if (separator === -1) return filterId;
  const categoryId = filterId.slice(0, separator);
  const optionId = filterId.slice(separator + 1);
  if (categoryId === OTHER_GROUP_ID) return optionId;
  const group = FILTER_GROUPS.find((candidate) => candidate.id === categoryId);
  const option = group?.options.find((candidate) => candidate.id === optionId);
  return option?.label ?? optionId;
}
