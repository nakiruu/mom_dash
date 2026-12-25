import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChefHat,
  ChevronRight,
  CircleAlert,
  Clock,
  History,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Rss,
  SearchX,
  SlidersHorizontal,
  Users,
  Utensils,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  backfillRecipeFeed,
  fetchMealieDashboard,
  fetchMealieRecipe,
  fetchRecipeFeed,
  importMealieRecipe,
  previewRecipeFromFeed,
} from '../api/client';
import type {
  MealieDashboardResponse,
  MealieMealPlanItem,
  MealieRecipeDetail,
  MealieRecipeSummary,
  RecipeFeedItem,
  RecipeFeedResponse,
} from '../../../shared/types';
import RecipeModal from '../components/RecipeModal';
import RecipeFilterModal from '../components/RecipeFilterModal';
import {
  buildFilterGroups,
  matchesSelectedFilters,
  resolveFilterLabel,
} from '../utils/recipeFilters';
import type { FilterableRecipeItem, FilterGroupView } from '../utils/recipeFilters';

const MEAL_ORDER: Record<string, number> = {
  breakfast: 0,
  brunch: 1,
  lunch: 2,
  dinner: 3,
  side: 4,
  snack: 5,
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseLocalDate(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateKey.trim());
  if (match) {
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const fallback = new Date(dateKey);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function formatMealDate(dateKey: string, todayKey: string, tomorrowKey: string): string {
  const key = dateKey.slice(0, 10);
  if (key === todayKey) return 'Today';
  if (key === tomorrowKey) return 'Tomorrow';
  const parsed = parseLocalDate(dateKey);
  if (!parsed) return dateKey;
  return parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function formatMealType(entryType: string): string {
  const trimmed = entryType.trim();
  if (!trimmed) return 'Meal';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function mealOrder(entryType: string): number {
  return MEAL_ORDER[entryType.trim().toLowerCase()] ?? 6;
}

function formatRelativeTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const minutes = Math.floor((Date.now() - parsed.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function feedPillClass(active: boolean): string {
  return `flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-[12px] border px-3.5 text-sm font-semibold transition-colors duration-fast ${
    active
      ? 'border-[#04b488]/80 bg-[#04b488]/25 text-white'
      : 'border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/[0.14] active:bg-white/[0.18]'
  }`;
}

function toFilterableRecipe(recipe: MealieRecipeSummary): FilterableRecipeItem {
  return {
    title: recipe.name,
    summary: recipe.description,
    tags: recipe.tags,
    categories: recipe.categories,
  };
}

function toFilterableFeedItem(item: RecipeFeedItem): FilterableRecipeItem {
  return {
    title: item.title,
    summary: item.summary,
    tags: [],
    categories: item.categories,
  };
}

function FilterButton({
  activeCount,
  onClick,
}: {
  activeCount: number;
  onClick: () => void;
}) {
  const active = activeCount > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={active ? `Open recipe filters, ${activeCount} active` : 'Open recipe filters'}
      className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border px-4 text-sm font-semibold transition-colors duration-fast ${
        active
          ? 'border-[#04b488] bg-[#04b488]/25 text-white hover:bg-[#04b488]/35 active:bg-[#04b488]/45'
          : 'border-white/20 bg-white/[0.10] text-white hover:bg-white/[0.18] active:bg-white/[0.24]'
      }`}
    >
      <SlidersHorizontal aria-hidden="true" size={16} strokeWidth={2} />
      Filters
      {active && (
        <span className="inline-flex h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#04b488] px-1 text-[11px] font-semibold leading-none tabular-nums text-white">
          {activeCount}
        </span>
      )}
    </button>
  );
}

function ActiveFilterChips({
  selectedIds,
  onRemove,
  onClearAll,
}: {
  selectedIds: string[];
  onRemove: (filterId: string) => void;
  onClearAll: () => void;
}) {
  if (selectedIds.length === 0) return null;
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2" data-no-swipe="true">
      <div
        className="kiosk-scroll-x flex min-w-0 flex-1 items-center gap-2"
        role="group"
        aria-label="Active recipe filters"
      >
        {selectedIds.map((filterId) => {
          const label = resolveFilterLabel(filterId);
          return (
            <span
              key={filterId}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 rounded-full border border-[#04b488]/60 bg-[#04b488]/20 pl-3 text-sm font-semibold text-white"
            >
              <span className="whitespace-nowrap">{label}</span>
              <button
                type="button"
                onClick={() => onRemove(filterId)}
                aria-label={`Remove filter ${label}`}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-white/80 transition-colors duration-fast hover:bg-white/[0.14] active:bg-white/[0.22]"
              >
                <X aria-hidden="true" size={14} strokeWidth={2.2} />
              </button>
            </span>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onClearAll}
        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24]"
      >
        Clear all
      </button>
    </div>
  );
}

function RecipeImage({
  src,
  alt,
  heightClass = 'h-[92px]',
}: {
  src: string | null;
  alt: string;
  heightClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span
        className={`flex ${heightClass} w-full shrink-0 items-center justify-center bg-white/[0.06] text-white/55`}
        aria-hidden="true"
      >
        <UtensilsCrossed size={28} strokeWidth={1.6} />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${heightClass} w-full shrink-0 object-cover`}
    />
  );
}

function RecipeCard({
  recipe,
  opening,
  onOpen,
}: {
  recipe: MealieRecipeSummary;
  opening: boolean;
  onOpen: (slugOrId: string) => void;
}) {
  const tags = (recipe.tags.length > 0 ? recipe.tags : recipe.categories).filter(
    (tag) => tag.trim().length > 0,
  );
  const hasMeta = Boolean(recipe.totalTime || recipe.recipeYield);

  return (
    <button
      type="button"
      onClick={() => onOpen(recipe.slug || recipe.id)}
      disabled={opening}
      aria-label={`View recipe ${recipe.name}`}
      className="relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#060809]/62 p-0 text-left text-white backdrop-blur-md transition-colors duration-fast hover:border-white/25 hover:bg-[#060809]/75 active:bg-[#060809]/80 disabled:opacity-70"
    >
      <RecipeImage src={recipe.imageUrl} alt="" />
      <span className="flex min-w-0 flex-1 flex-col p-3">
        <span className="line-clamp-2 text-[14px] font-semibold leading-snug text-white">
          {recipe.name}
        </span>
        {hasMeta && (
          <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-white/70">
            {recipe.totalTime && (
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden="true" size={12} strokeWidth={2} />
                {recipe.totalTime}
              </span>
            )}
            {recipe.recipeYield && (
              <span className="inline-flex items-center gap-1">
                <Users aria-hidden="true" size={12} strokeWidth={2} />
                {recipe.recipeYield}
              </span>
            )}
          </span>
        )}
        {tags.length > 0 && (
          <span className="mt-2 flex flex-wrap gap-1">
            {tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold text-white/85"
              >
                {tag}
              </span>
            ))}
          </span>
        )}
      </span>
      {opening && (
        <span
          className="absolute inset-0 flex items-center justify-center bg-[#060809]/60 backdrop-blur-sm"
          aria-hidden="true"
        >
          <Loader2 size={22} className="animate-spin text-white" />
        </span>
      )}
    </button>
  );
}

function MealPlanCard({
  item,
  todayKey,
  tomorrowKey,
  opening,
  onOpen,
}: {
  item: MealieMealPlanItem;
  todayKey: string;
  tomorrowKey: string;
  opening: boolean;
  onOpen: (slugOrId: string) => void;
}) {
  const slugOrId = item.recipeSlug || item.recipeId;
  const title = item.recipeName || item.title || 'Planned meal';
  const dateLabel = formatMealDate(item.date, todayKey, tomorrowKey);
  const mealLabel = formatMealType(item.entryType);

  const inner = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-white/65">
          {dateLabel}
        </span>
        <span className="rounded-full border border-[#04b488]/50 bg-[#04b488]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
          {mealLabel}
        </span>
      </span>
      <span className="mt-1 flex items-center justify-between gap-1.5">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-white">
          {title}
        </span>
        {slugOrId &&
          (opening ? (
            <Loader2
              aria-hidden="true"
              size={16}
              className="shrink-0 animate-spin text-white/80"
            />
          ) : (
            <ChevronRight
              aria-hidden="true"
              size={16}
              strokeWidth={2}
              className="shrink-0 text-white/60"
            />
          ))}
      </span>
    </>
  );

  if (!slugOrId) {
    return (
      <div className="flex min-h-[68px] w-[200px] shrink-0 flex-col justify-center rounded-[16px] border border-white/[0.12] bg-[#060809]/58 px-3 py-2 text-white backdrop-blur-md">
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(slugOrId)}
      disabled={opening}
      aria-label={`Open recipe ${title}`}
      className="flex min-h-[68px] w-[200px] shrink-0 flex-col justify-center rounded-[16px] border border-white/[0.12] bg-[#060809]/58 px-3 py-2 text-left text-white backdrop-blur-md transition-colors duration-fast hover:border-white/25 hover:bg-[#060809]/72 active:bg-[#060809]/80 disabled:opacity-70"
    >
      {inner}
    </button>
  );
}

function FeedRecipeCard({
  item,
  added,
  importing,
  previewing,
  onAdd,
  onPreview,
}: {
  item: RecipeFeedItem;
  added: boolean;
  importing: boolean;
  previewing: boolean;
  onAdd: (item: RecipeFeedItem) => void;
  onPreview: (item: RecipeFeedItem) => void;
}) {
  const categories = item.categories.filter((category) => category.trim().length > 0);
  const publishedLabel = formatRelativeTime(item.publishedAt);

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#060809]/62 text-white backdrop-blur-md">
      <RecipeImage src={item.imageUrl ?? null} alt="" heightClass="h-[88px]" />
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate rounded-full border border-[#04b488]/40 bg-[#04b488]/15 px-2 py-0.5 text-[10px] font-semibold text-[#c9fbee]">
            {item.sourceName}
          </span>
          {publishedLabel && (
            <span className="shrink-0 text-[10px] font-semibold text-white/55">
              {publishedLabel}
            </span>
          )}
        </div>
        <h3 className="mt-1.5 line-clamp-2 text-[14px] font-semibold leading-snug text-white">
          {item.title}
        </h3>
        {item.summary && (
          <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-white/65">
            {item.summary}
          </p>
        )}
        {categories.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {categories.slice(0, 3).map((category) => (
              <span
                key={category}
                className="rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold text-white/85"
              >
                {category}
              </span>
            ))}
          </div>
        )}
        <div className="mt-auto flex items-stretch gap-2 pt-2.5">
          <button
            type="button"
            onClick={() => onAdd(item)}
            disabled={added || importing}
            aria-label={
              added ? `${item.title} added to Mealie` : `Add ${item.title} to Mealie`
            }
            className={`inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[12px] border px-3 text-sm font-semibold transition-colors duration-fast disabled:opacity-100 ${
              added
                ? 'border-[#04b488]/70 bg-[#04b488]/20 text-[#c9fbee]'
                : 'border-transparent bg-[#04b488] text-white hover:bg-[#039c76] active:bg-[#038a69] disabled:opacity-70'
            }`}
          >
            {importing ? (
              <Loader2 aria-hidden="true" size={15} className="shrink-0 animate-spin" />
            ) : added ? (
              <Check aria-hidden="true" size={15} strokeWidth={2.5} className="shrink-0" />
            ) : (
              <Plus aria-hidden="true" size={15} strokeWidth={2.2} className="shrink-0" />
            )}
            <span className="truncate">
              {importing ? 'Adding…' : added ? 'Added' : 'Add to Mealie'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onPreview(item)}
            disabled={previewing}
            aria-label={`Preview ${item.title}`}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24] disabled:opacity-70"
          >
            {previewing ? (
              <>
                <Loader2 aria-hidden="true" size={15} className="shrink-0 animate-spin" />
                Loading…
              </>
            ) : (
              'Preview'
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

export default function MealiePage() {
  const [viewMode, setViewMode] = useState<'kitchen' | 'add'>('kitchen');

  const [dashboard, setDashboard] = useState<MealieDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [kitchenFilterIds, setKitchenFilterIds] = useState<string[]>([]);
  const [filterModal, setFilterModal] = useState<'kitchen' | 'feed' | null>(null);

  const [selectedRecipe, setSelectedRecipe] = useState<MealieRecipeDetail | null>(null);
  const [previewSourceItem, setPreviewSourceItem] = useState<RecipeFeedItem | null>(null);
  const [previewingUrl, setPreviewingUrl] = useState<string | null>(null);
  const [openingRecipeId, setOpeningRecipeId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [recipeFeed, setRecipeFeed] = useState<RecipeFeedResponse | null>(null);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [feedSearch, setFeedSearch] = useState('');
  const [feedSourceId, setFeedSourceId] = useState('all');
  const [feedFilterIds, setFeedFilterIds] = useState<string[]>([]);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillNotice, setBackfillNotice] = useState<string | null>(null);
  const [importingLinks, setImportingLinks] = useState<Set<string>>(() => new Set());
  const [importedLinks, setImportedLinks] = useState<Set<string>>(() => new Set());

  const dashboardRequestRef = useRef(0);
  const recipeRequestRef = useRef(0);
  const previewRequestRef = useRef(0);
  const feedRequestRef = useRef(0);
  const feedServerQueryRef = useRef('');
  const importingLinksRef = useRef<Set<string>>(new Set());
  const didMountRef = useRef(false);

  const loadDashboard = useCallback(
    async (query: string, mode: 'initial' | 'refresh' | 'search' | 'silent') => {
      const requestId = ++dashboardRequestRef.current;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      try {
        const next = await fetchMealieDashboard(query || undefined);
        if (requestId !== dashboardRequestRef.current) return;
        setDashboard(next);
        setError(null);
      } catch (err) {
        if (requestId !== dashboardRequestRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load Mealie recipes.');
      } finally {
        if (requestId === dashboardRequestRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      void loadDashboard('', 'initial');
      return;
    }
    void loadDashboard(searchQuery, 'search');
  }, [searchQuery, loadDashboard]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchQuery) return;
    const timeout = window.setTimeout(() => {
      setSearchQuery(trimmed);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput, searchQuery]);

  const openRecipe = useCallback(async (slugOrId: string) => {
    const requestId = ++recipeRequestRef.current;
    previewRequestRef.current += 1;
    setPreviewingUrl(null);
    setPreviewSourceItem(null);
    setOpeningRecipeId(slugOrId);
    setActionError(null);
    try {
      const detail = await fetchMealieRecipe(slugOrId);
      if (requestId !== recipeRequestRef.current) return;
      setSelectedRecipe(detail);
    } catch (err) {
      if (requestId !== recipeRequestRef.current) return;
      setActionError(err instanceof Error ? err.message : 'Unable to load that recipe.');
    } finally {
      if (requestId === recipeRequestRef.current) {
        setOpeningRecipeId(null);
      }
    }
  }, []);

  const loadFeed = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent', query?: string) => {
      const requestId = ++feedRequestRef.current;
      if (mode === 'initial') setFeedLoading(true);
      if (mode === 'refresh') setFeedRefreshing(true);
      try {
        const next = await fetchRecipeFeed(mode === 'refresh', query);
        if (requestId !== feedRequestRef.current) return;
        setRecipeFeed(next);
        setFeedError(next.error ?? null);
      } catch (err) {
        if (requestId !== feedRequestRef.current) return;
        setFeedError(err instanceof Error ? err.message : 'Unable to load recipe feeds.');
      } finally {
        if (requestId === feedRequestRef.current) {
          if (mode === 'initial') setFeedLoading(false);
          if (mode === 'refresh') setFeedRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void loadFeed('initial');
  }, [loadFeed]);

  useEffect(() => {
    const trimmed = feedSearch.trim();
    if (trimmed.length < 2) {
      if (feedServerQueryRef.current) {
        feedServerQueryRef.current = '';
        void loadFeed('silent');
      }
      return undefined;
    }
    if (feedServerQueryRef.current === trimmed) return undefined;
    const totalArchived = recipeFeed?.totalArchived;
    const hasArchiveGap =
      typeof totalArchived === 'number' && totalArchived > (recipeFeed?.items.length ?? 0);
    if (!hasArchiveGap) return undefined;
    const timeout = window.setTimeout(() => {
      feedServerQueryRef.current = trimmed;
      void loadFeed('silent', trimmed);
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [feedSearch, recipeFeed, loadFeed]);

  const handleBackfill = useCallback(async () => {
    setBackfilling(true);
    setBackfillNotice(null);
    setFeedError(null);
    try {
      const result = await backfillRecipeFeed();
      if (result.error) {
        setFeedError(result.error);
        return;
      }
      setBackfillNotice(
        result.added > 0
          ? `+${result.added} older ${result.added === 1 ? 'recipe' : 'recipes'} added · ${result.totalArchived} indexed`
          : `Archive up to date · ${result.totalArchived} indexed`,
      );
      feedServerQueryRef.current = '';
      await loadFeed('silent');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load older recipes.');
    } finally {
      setBackfilling(false);
    }
  }, [loadFeed]);

  const importRecipe = useCallback(
    async (item: RecipeFeedItem) => {
      if (importingLinksRef.current.has(item.link) || importedLinks.has(item.link)) return;
      importingLinksRef.current.add(item.link);
      setImportingLinks(new Set(importingLinksRef.current));
      setFeedError(null);
      try {
        const result = await importMealieRecipe({
          url: item.link,
          title: item.title,
          summary: item.summary,
          imageUrl: item.imageUrl ?? null,
          categories: item.categories,
          sourceName: item.sourceName,
        });
        if (result.importedToMealie === false) {
          setFeedError(result.message || 'Recipe could not be imported to Mealie.');
          return;
        }
        setImportedLinks((prev) => new Set(prev).add(item.link));
        void loadDashboard(searchQuery, 'silent');
      } catch (err) {
        setFeedError(err instanceof Error ? err.message : 'Unable to add recipe to Mealie.');
      } finally {
        importingLinksRef.current.delete(item.link);
        setImportingLinks(new Set(importingLinksRef.current));
      }
    },
    [importedLinks, loadDashboard, searchQuery],
  );

  const previewFeedItem = useCallback(async (item: RecipeFeedItem) => {
    const requestId = ++previewRequestRef.current;
    setPreviewingUrl(item.link);
    setFeedError(null);
    try {
      const detail = await previewRecipeFromFeed({
        url: item.link,
        title: item.title,
        summary: item.summary,
        imageUrl: item.imageUrl ?? null,
        categories: item.categories,
        sourceName: item.sourceName,
      });
      if (requestId !== previewRequestRef.current) return;
      setPreviewSourceItem(item);
      setSelectedRecipe(detail);
    } catch (err) {
      if (requestId !== previewRequestRef.current) return;
      setPreviewSourceItem(item);
      setSelectedRecipe({
        id: `feed-${item.id}`,
        slug: '',
        name: item.title,
        description: item.summary,
        imageUrl: item.imageUrl ?? null,
        tags: item.categories,
        categories: item.categories,
        ingredients: [],
        instructions: [],
        orgUrl: item.link,
      });
      setFeedError(err instanceof Error ? err.message : 'Unable to preview that recipe.');
    } finally {
      if (requestId === previewRequestRef.current) {
        setPreviewingUrl(null);
      }
    }
  }, []);

  const closeRecipeModal = useCallback(() => {
    previewRequestRef.current += 1;
    setPreviewingUrl(null);
    setPreviewSourceItem(null);
    setSelectedRecipe(null);
  }, []);

  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const tomorrowKey = useMemo(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return toLocalDateKey(tomorrow);
  }, []);

  const upcomingMealPlan = useMemo(() => {
    if (!dashboard) return [];
    const sorted = [...dashboard.mealPlan].sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) return byDate;
      return mealOrder(a.entryType) - mealOrder(b.entryType);
    });
    const upcoming = sorted.filter((item) => item.date.slice(0, 10) >= todayKey);
    return upcoming.length > 0 ? upcoming : sorted;
  }, [dashboard, todayKey]);

  const kitchenEntries = useMemo(
    () =>
      (dashboard?.recipes ?? []).map((recipe) => ({
        recipe,
        filterable: toFilterableRecipe(recipe),
      })),
    [dashboard],
  );

  const kitchenGroups = useMemo<FilterGroupView[]>(
    () => buildFilterGroups(kitchenEntries.map((entry) => entry.filterable)),
    [kitchenEntries],
  );

  const visibleRecipes = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return kitchenEntries
      .filter(({ filterable, recipe }) => {
        if (!matchesSelectedFilters(filterable, kitchenFilterIds, kitchenGroups)) return false;
        if (!needle) return true;
        const haystack = [
          recipe.name,
          recipe.description,
          ...recipe.tags,
          ...recipe.categories,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(needle);
      })
      .map((entry) => entry.recipe);
  }, [kitchenEntries, searchQuery, kitchenFilterIds, kitchenGroups]);

  const toggleKitchenFilter = useCallback((filterId: string) => {
    setKitchenFilterIds((prev) =>
      prev.includes(filterId) ? prev.filter((id) => id !== filterId) : [...prev, filterId],
    );
  }, []);

  const clearKitchenFilterIds = useCallback(() => {
    setKitchenFilterIds([]);
  }, []);

  const clearFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setKitchenFilterIds([]);
  };

  const enabledFeedSources = useMemo(
    () => (recipeFeed?.sources ?? []).filter((source) => source.enabled),
    [recipeFeed],
  );

  const activeFeedSourceId =
    feedSourceId !== 'all' && enabledFeedSources.some((source) => source.id === feedSourceId)
      ? feedSourceId
      : 'all';

  const sourceFilteredFeedItems = useMemo(() => {
    const items = recipeFeed?.items ?? [];
    if (activeFeedSourceId === 'all') return items;
    return items.filter((item) => item.sourceId === activeFeedSourceId);
  }, [recipeFeed, activeFeedSourceId]);

  const feedEntries = useMemo(
    () =>
      sourceFilteredFeedItems.map((item) => ({
        item,
        filterable: toFilterableFeedItem(item),
      })),
    [sourceFilteredFeedItems],
  );

  const feedGroups = useMemo<FilterGroupView[]>(
    () => buildFilterGroups(feedEntries.map((entry) => entry.filterable)),
    [feedEntries],
  );

  const visibleFeedItems = useMemo(() => {
    const needle = feedSearch.trim().toLowerCase();
    return feedEntries
      .filter(({ item, filterable }) => {
        if (!matchesSelectedFilters(filterable, feedFilterIds, feedGroups)) return false;
        if (!needle) return true;
        const haystack = [item.title, item.summary, item.sourceName, ...item.categories]
          .join(' ')
          .toLowerCase();
        return haystack.includes(needle);
      })
      .map((entry) => entry.item);
  }, [feedEntries, feedFilterIds, feedGroups, feedSearch]);

  const toggleFeedFilter = useCallback((filterId: string) => {
    setFeedFilterIds((prev) =>
      prev.includes(filterId) ? prev.filter((id) => id !== filterId) : [...prev, filterId],
    );
  }, []);

  const clearFeedFilterIds = useCallback(() => {
    setFeedFilterIds([]);
  }, []);

  const existingRecipeTitles = useMemo(
    () => new Set((dashboard?.recipes ?? []).map((recipe) => recipe.name.trim().toLowerCase())),
    [dashboard],
  );

  const isFeedItemAdded = (item: RecipeFeedItem) =>
    importedLinks.has(item.link) || existingRecipeTitles.has(item.title.trim().toLowerCase());

  const feedFiltersActive =
    Boolean(feedSearch.trim()) || activeFeedSourceId !== 'all' || feedFilterIds.length > 0;

  const clearFeedFilters = () => {
    setFeedSearch('');
    setFeedSourceId('all');
    setFeedFilterIds([]);
  };

  const showDashboard = dashboard !== null;
  const notConfigured =
    dashboard !== null && dashboard.configured === false && !dashboard.demoMode;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-2 bg-[#060809]/35 p-3 text-white">
      <header className="shrink-0 rounded-[20px] border border-white/[0.12] bg-[#060809]/62 px-4 pb-2 pt-3 text-white backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.10] text-white"
              aria-hidden="true"
            >
              <ChefHat size={19} strokeWidth={1.9} />
            </span>
            <h1 className="whitespace-nowrap text-[19px] font-semibold leading-none text-white">
              Mealie Kitchen
            </h1>
          </div>

          <div
            className="flex shrink-0 items-center gap-1 rounded-[14px] border border-white/[0.12] bg-[#060809]/55 p-1"
            role="group"
            aria-label="Mealie view"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'kitchen'}
              onClick={() => setViewMode('kitchen')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] px-3.5 text-sm font-semibold transition-colors duration-fast ${
                viewMode === 'kitchen'
                  ? 'bg-[#04b488] text-white'
                  : 'text-white/75 hover:bg-white/[0.10] active:bg-white/[0.16]'
              }`}
            >
              <ChefHat aria-hidden="true" size={16} strokeWidth={2} />
              Kitchen
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'add'}
              onClick={() => setViewMode('add')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] px-3.5 text-sm font-semibold transition-colors duration-fast ${
                viewMode === 'add'
                  ? 'bg-[#04b488] text-white'
                  : 'text-white/75 hover:bg-white/[0.10] active:bg-white/[0.16]'
              }`}
            >
              <Plus aria-hidden="true" size={16} strokeWidth={2.2} />
              Add Recipe
            </button>
          </div>

          {viewMode === 'kitchen' && dashboard?.demoMode && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-full border border-[#04b488]/50 bg-[#04b488]/20 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              <Info aria-hidden="true" size={13} strokeWidth={2} />
              Demo Mode
            </span>
          )}

          {viewMode === 'kitchen' && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <form
                role="search"
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSearchQuery(searchInput.trim());
                }}
              >
                <label htmlFor="recipe-search" className="sr-only">
                  Search recipes
                </label>
                <input
                  id="recipe-search"
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search recipes…"
                  className="h-11 w-[220px] shrink-0 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm text-white placeholder:text-white/55"
                />
              </form>

              <FilterButton
                activeCount={kitchenFilterIds.length}
                onClick={() => setFilterModal('kitchen')}
              />

              <button
                type="button"
                onClick={() => void loadDashboard(searchQuery, 'refresh')}
                disabled={refreshing || loading}
                aria-label="Refresh Mealie recipes and meal plan"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24] disabled:opacity-60"
              >
                <RefreshCw
                  aria-hidden="true"
                  size={16}
                  strokeWidth={2}
                  className={refreshing ? 'animate-spin' : undefined}
                />
                Refresh
              </button>
            </div>
          )}
        </div>

        {viewMode === 'kitchen' && kitchenFilterIds.length > 0 && (
          <div className="mt-2" data-no-swipe="true">
            <ActiveFilterChips
              selectedIds={kitchenFilterIds}
              onRemove={toggleKitchenFilter}
              onClearAll={clearKitchenFilterIds}
            />
          </div>
        )}
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-2">
        {viewMode === 'add' ? (
          <section
            aria-labelledby="add-recipe-heading"
            className="flex min-h-0 flex-1 flex-col gap-2"
          >
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[20px] border border-white/[0.12] bg-[#060809]/62 px-4 py-2.5 text-white backdrop-blur-xl">
              <h2
                id="add-recipe-heading"
                className="flex items-center gap-1.5 text-[15px] font-semibold text-white"
              >
                <Rss aria-hidden="true" size={17} strokeWidth={2} />
                Add Recipe
              </h2>

              {typeof recipeFeed?.totalArchived === 'number' && (
                <span className="inline-flex shrink-0 items-center rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[11px] font-semibold text-white/75">
                  {feedFiltersActive
                    ? `${visibleFeedItems.length} of ${recipeFeed.totalArchived}`
                    : `${recipeFeed.totalArchived} archived`}
                </span>
              )}

              <span className="shrink-0 text-[11px] font-semibold text-white/55">
                {visibleFeedItems.length} {visibleFeedItems.length === 1 ? 'recipe' : 'recipes'}
                {feedFilterIds.length > 0
                  ? ` · ${feedFilterIds.length} filter${feedFilterIds.length === 1 ? '' : 's'}`
                  : ''}
              </span>

              <form
                role="search"
                className="ml-auto flex min-w-0 flex-1 items-center gap-2"
                onSubmit={(event) => event.preventDefault()}
              >
                <label htmlFor="feed-search" className="sr-only">
                  Search recipe feeds
                </label>
                <input
                  id="feed-search"
                  type="search"
                  value={feedSearch}
                  onChange={(event) => setFeedSearch(event.target.value)}
                  placeholder="Search new recipes…"
                  className="min-h-[44px] min-w-0 flex-1 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm text-white placeholder:text-white/55"
                />
              </form>

              <FilterButton
                activeCount={feedFilterIds.length}
                onClick={() => setFilterModal('feed')}
              />

              <button
                type="button"
                onClick={() => void handleBackfill()}
                disabled={backfilling || feedLoading || feedRefreshing}
                aria-label="Load older recipes into the archive"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24] disabled:opacity-60"
              >
                {backfilling ? (
                  <>
                    <Loader2 aria-hidden="true" size={16} strokeWidth={2} className="animate-spin" />
                    Loading…
                  </>
                ) : (
                  <>
                    <History aria-hidden="true" size={16} strokeWidth={2} />
                    Load Older
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void loadFeed('refresh')}
                disabled={feedRefreshing || feedLoading || backfilling}
                aria-label="Refresh recipe feeds"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24] disabled:opacity-60"
              >
                <RefreshCw
                  aria-hidden="true"
                  size={16}
                  strokeWidth={2}
                  className={feedRefreshing ? 'animate-spin' : undefined}
                />
                Refresh Feeds
              </button>
            </div>

            {backfillNotice && (
              <div
                role="status"
                className="flex shrink-0 items-center gap-2 rounded-[12px] border border-[#04b488]/50 bg-[#04b488]/20 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Check aria-hidden="true" size={15} className="shrink-0" />
                <span className="line-clamp-2 min-w-0 flex-1">{backfillNotice}</span>
                <button
                  type="button"
                  onClick={() => setBackfillNotice(null)}
                  aria-label="Dismiss archive notice"
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] border border-white/15 bg-white/[0.08] text-white/80 transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.22]"
                >
                  <X aria-hidden="true" size={15} strokeWidth={2.2} />
                </button>
              </div>
            )}

            {feedError && recipeFeed && (
              <div
                role="alert"
                className="flex shrink-0 items-center gap-2 rounded-[12px] border border-red-400/40 bg-[#060809]/60 px-3 py-1.5 text-xs font-semibold text-red-200"
              >
                <CircleAlert aria-hidden="true" size={15} className="shrink-0" />
                <span className="line-clamp-2 min-w-0 flex-1">{feedError}</span>
                <button
                  type="button"
                  onClick={() => setFeedError(null)}
                  aria-label="Dismiss error"
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] border border-white/15 bg-white/[0.08] text-white/80 transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.22]"
                >
                  <X aria-hidden="true" size={15} strokeWidth={2.2} />
                </button>
              </div>
            )}

            {recipeFeed && (
              <div className="flex shrink-0 flex-col gap-1.5">
                <div className="flex items-center gap-2" data-no-swipe="true">
                  <span className="w-[48px] shrink-0 text-xs font-semibold text-white/65">
                    Source
                  </span>
                  <div
                    className="kiosk-scroll-x flex min-w-0 flex-1 items-center gap-2"
                    role="group"
                    aria-label="Filter recipes by source"
                  >
                    <button
                      type="button"
                      aria-pressed={activeFeedSourceId === 'all'}
                      onClick={() => setFeedSourceId('all')}
                      className={feedPillClass(activeFeedSourceId === 'all')}
                    >
                      All Sources
                    </button>
                    {enabledFeedSources.map((source) => (
                      <button
                        key={source.id}
                        type="button"
                        aria-pressed={activeFeedSourceId === source.id}
                        onClick={() => setFeedSourceId(source.id)}
                        className={feedPillClass(activeFeedSourceId === source.id)}
                      >
                        {source.name}
                      </button>
                    ))}
                  </div>
                </div>

                {feedFilterIds.length > 0 && (
                  <ActiveFilterChips
                    selectedIds={feedFilterIds}
                    onRemove={toggleFeedFilter}
                    onClearAll={clearFeedFilterIds}
                  />
                )}
              </div>
            )}

            <div className="kiosk-scroll min-h-0 flex-1 pr-1">
              {feedLoading && !recipeFeed ? (
                <div
                  role="status"
                  className="flex min-h-[160px] flex-col items-center justify-center gap-2 text-sm text-white/70"
                >
                  <Loader2 aria-hidden="true" size={22} className="animate-spin" />
                  Loading recipe feeds…
                </div>
              ) : !recipeFeed ? (
                <div
                  role="alert"
                  className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-white backdrop-blur-md"
                >
                  <CircleAlert aria-hidden="true" size={26} className="text-[#b91c1c]" />
                  <p className="text-sm font-semibold text-white">Recipe feeds unavailable</p>
                  <p className="max-w-[420px] break-words text-xs text-white/65">
                    {feedError ?? 'Unable to load recipe feeds.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadFeed('initial')}
                    className="mt-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-[#04b488]/70 bg-[#04b488]/25 px-5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#04b488]/35 active:bg-[#04b488]/45"
                  >
                    <RefreshCw aria-hidden="true" size={15} strokeWidth={2} />
                    Retry
                  </button>
                </div>
              ) : enabledFeedSources.length === 0 ? (
                <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-white backdrop-blur-md">
                  <Rss aria-hidden="true" size={26} strokeWidth={1.6} className="text-white/55" />
                  <p className="text-sm font-semibold text-white">No recipe sources enabled</p>
                  <p className="max-w-[420px] text-xs text-white/65">
                    Enable or add recipe RSS feeds in Admin → Recipe RSS Sources.
                  </p>
                  {feedFiltersActive && (
                    <button
                      type="button"
                      onClick={clearFeedFilters}
                      className="mt-1 inline-flex min-h-[44px] items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24]"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              ) : visibleFeedItems.length === 0 ? (
                <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-white backdrop-blur-md">
                  <SearchX aria-hidden="true" size={26} strokeWidth={1.6} className="text-white/55" />
                  <p className="text-sm font-semibold text-white">No new recipes found</p>
                  <p className="text-xs text-white/65">
                    {feedFiltersActive
                      ? 'Try a different search term, source or filter.'
                      : 'No recipes in the feed yet. Tap Refresh Feeds to check again.'}
                  </p>
                  {feedFiltersActive && (
                    <button
                      type="button"
                      onClick={clearFeedFilters}
                      className="mt-1 inline-flex min-h-[44px] items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24]"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              ) : (
                <ul className="grid grid-cols-3 gap-3 pb-1 max-[860px]:grid-cols-2 max-[600px]:grid-cols-1">
                  {visibleFeedItems.map((item) => (
                    <li key={item.id} className="min-w-0">
                      <FeedRecipeCard
                        item={item}
                        added={isFeedItemAdded(item)}
                        importing={importingLinks.has(item.link)}
                        previewing={previewingUrl === item.link}
                        onAdd={(value) => void importRecipe(value)}
                        onPreview={(value) => void previewFeedItem(value)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <>
        {actionError && (
          <div
            role="alert"
            className="flex shrink-0 items-start gap-2 rounded-[12px] border border-red-400/40 bg-[#060809]/60 px-3 py-2 text-xs font-semibold text-red-200"
          >
            <CircleAlert aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
            <span className="line-clamp-2 min-w-0 flex-1">{actionError}</span>
          </div>
        )}

        {loading && !dashboard ? (
          <div
            role="status"
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-sm text-white/70"
          >
            <Loader2 aria-hidden="true" size={22} className="animate-spin" />
            Loading kitchen…
          </div>
        ) : !dashboard ? (
          <div
            role="alert"
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center"
          >
            <CircleAlert aria-hidden="true" size={26} className="text-[#b91c1c]" />
            <p className="text-sm font-semibold text-white">Kitchen unavailable</p>
            <p className="max-w-[420px] break-words text-xs text-white/65">
              {error ?? 'Unable to load Mealie recipes and meal plan.'}
            </p>
            <button
              type="button"
              onClick={() => void loadDashboard(searchQuery, 'initial')}
              className="mt-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-[#04b488]/70 bg-[#04b488]/25 px-5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#04b488]/35 active:bg-[#04b488]/45"
            >
              <RefreshCw aria-hidden="true" size={15} strokeWidth={2} />
              Retry
            </button>
          </div>
        ) : notConfigured ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-[22px] border border-white/12 bg-[#060809]/60 px-4 text-center text-white backdrop-blur-md">
            <UtensilsCrossed aria-hidden="true" size={28} strokeWidth={1.6} className="text-white/55" />
            <p className="text-sm font-semibold text-white">Mealie is not configured</p>
            <p className="max-w-[460px] break-words text-xs text-white/65">
              {dashboard.error ||
                'Add MEALIE_URL and MEALIE_API_TOKEN to .env on the host to load recipes and the meal plan.'}
            </p>
          </div>
        ) : showDashboard ? (
          <>
            {error && (
              <div
                role="alert"
                className="flex shrink-0 items-start gap-2 rounded-[12px] border border-red-400/40 bg-[#060809]/60 px-3 py-2 text-xs font-semibold text-red-200"
              >
                <CircleAlert aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
                <span className="line-clamp-2 min-w-0 flex-1">{error}</span>
              </div>
            )}

            <section aria-labelledby="meal-plan-heading" className="shrink-0">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2
                  id="meal-plan-heading"
                  className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-white/70"
                >
                  <Utensils aria-hidden="true" size={14} strokeWidth={2} />
                  Meal Plan
                </h2>
                <span className="text-[11px] font-semibold text-white/55">
                  {upcomingMealPlan.length} {upcomingMealPlan.length === 1 ? 'meal' : 'meals'} planned
                </span>
              </div>
              {upcomingMealPlan.length === 0 ? (
                <p className="rounded-[16px] border border-white/12 bg-[#060809]/60 px-3 py-3 text-sm text-white">
                  No meals planned right now.
                </p>
              ) : (
                <div
                  className="kiosk-scroll-x flex gap-2 pb-1"
                  data-no-swipe="true"
                  aria-label="Planned meals"
                >
                  {upcomingMealPlan.map((item) => {
                    const slugOrId = item.recipeSlug || item.recipeId || '';
                    return (
                      <MealPlanCard
                        key={item.id}
                        item={item}
                        todayKey={todayKey}
                        tomorrowKey={tomorrowKey}
                        opening={Boolean(slugOrId) && openingRecipeId === slugOrId}
                        onOpen={(value) => void openRecipe(value)}
                      />
                    );
                  })}
                </div>
              )}
            </section>

            <section aria-labelledby="recipes-heading" className="flex min-h-0 flex-1 flex-col">
              <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
                <h2
                  id="recipes-heading"
                  className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-white/70"
                >
                  <ChefHat aria-hidden="true" size={14} strokeWidth={2} />
                  Recipes
                </h2>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-white/55">
                    {visibleRecipes.length} {visibleRecipes.length === 1 ? 'recipe' : 'recipes'}
                    {kitchenFilterIds.length > 0
                      ? ` · ${kitchenFilterIds.length} filter${kitchenFilterIds.length === 1 ? '' : 's'}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setViewMode('add')}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-3.5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69]"
                  >
                    <Plus aria-hidden="true" size={16} strokeWidth={2.2} />
                    Add Recipe
                  </button>
                </div>
              </div>

              <div className="kiosk-scroll min-h-0 flex-1 pr-1">
                {visibleRecipes.length === 0 ? (
                  <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-white backdrop-blur-md">
                    <SearchX aria-hidden="true" size={26} strokeWidth={1.6} className="text-white/55" />
                    <p className="text-sm font-semibold text-white">No recipes found</p>
                    <p className="text-xs text-white/65">
                      Try a different search term or filter.
                    </p>
                    {(searchInput.trim() || kitchenFilterIds.length > 0) && (
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="mt-1 inline-flex min-h-[44px] items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24]"
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="grid grid-cols-3 gap-3 pb-1 max-[860px]:grid-cols-2 max-[600px]:grid-cols-1">
                    {visibleRecipes.map((recipe) => {
                      const slugOrId = recipe.slug || recipe.id;
                      return (
                        <li key={recipe.id} className="min-w-0">
                          <RecipeCard
                            recipe={recipe}
                            opening={openingRecipeId === slugOrId}
                            onOpen={(value) => void openRecipe(value)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>
          </>
        ) : null}
          </>
        )}
      </main>

      {selectedRecipe && (
        <RecipeModal
          recipe={selectedRecipe}
          onClose={closeRecipeModal}
          onAddToMealie={
            previewSourceItem ? () => void importRecipe(previewSourceItem) : undefined
          }
          addingToMealie={
            previewSourceItem ? importingLinks.has(previewSourceItem.link) : undefined
          }
          addedToMealie={previewSourceItem ? isFeedItemAdded(previewSourceItem) : undefined}
        />
      )}

      {filterModal === 'kitchen' && (
        <RecipeFilterModal
          groups={kitchenGroups}
          selectedFilterIds={kitchenFilterIds}
          matchingCount={visibleRecipes.length}
          onToggle={toggleKitchenFilter}
          onClearAll={clearKitchenFilterIds}
          onClose={() => setFilterModal(null)}
        />
      )}

      {filterModal === 'feed' && (
        <RecipeFilterModal
          groups={feedGroups}
          selectedFilterIds={feedFilterIds}
          matchingCount={visibleFeedItems.length}
          onToggle={toggleFeedFilter}
          onClearAll={clearFeedFilterIds}
          onClose={() => setFilterModal(null)}
        />
      )}
    </div>
  );
}
