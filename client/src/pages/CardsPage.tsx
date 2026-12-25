import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronRight,
  ClipboardList,
  CloudRain,
  CloudSun,
  Droplets,
  Home,
  Lightbulb,
  Loader2,
  Newspaper,
  RefreshCw,
  Server,
  ShoppingCart,
  Wind,
} from 'lucide-react';
import {
  fetchHealth,
  fetchNews,
  fetchWeather,
  fetchWeatherRadar,
  type HealthResponse,
} from '../api/client';
import type {
  NewsFeedResponse,
  WeatherRadarResponse,
  WeatherResponse,
} from '../../../shared/types';
import NewsModal, { formatRelativeTime } from '../components/NewsModal';
import { ConditionIcon } from '../components/WeatherDashboardView';
import WeatherModal from '../components/WeatherModal';

const CARD_CLASS =
  'flex min-h-0 flex-col overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#060809]/62 p-3.5 text-white backdrop-blur-xl shadow-[0_12px_32px_rgba(6,8,9,0.28)]';
const TILE_CLASS =
  'border border-white/[0.10] bg-white/[0.07] text-white hover:bg-white/[0.12]';
const GHOST_BUTTON_CLASS =
  'border border-white/20 bg-white/[0.12] text-white hover:bg-white/[0.20]';

function PlaceholderBadge() {
  return (
    <span className="shrink-0 rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/75">
      Placeholder
    </span>
  );
}

function CardHeader({
  icon,
  title,
  badge = true,
  right,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: boolean;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-white/[0.12] bg-white/[0.10] text-white">
          {icon}
        </span>
        <h2 className="truncate text-[15px] font-semibold text-white">{title}</h2>
      </div>
      {right ?? (badge ? <PlaceholderBadge /> : null)}
    </div>
  );
}

interface GroceryItem {
  id: string;
  label: string;
  qty: string;
}

const INITIAL_GROCERIES: GroceryItem[] = [
  { id: 'milk', label: 'Whole milk', qty: '1 gal' },
  { id: 'eggs', label: 'Eggs', qty: '1 dozen' },
  { id: 'bananas', label: 'Bananas', qty: '6' },
];

interface ChoreItem {
  id: string;
  label: string;
}

const INITIAL_CHORES: ChoreItem[] = [
  { id: 'dishes', label: 'Dishes' },
  { id: 'laundry', label: 'Laundry' },
  { id: 'trash', label: 'Take out trash' },
];

function WeatherCard() {
  const [weather, setWeather] = useState<WeatherResponse | null>(null);
  const [radar, setRadar] = useState<WeatherRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [radarLoading, setRadarLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const weatherReqRef = useRef(0);
  const radarReqRef = useRef(0);
  const lastRadarAtRef = useRef(0);

  const loadWeather = useCallback(async (manual: boolean) => {
    const requestId = ++weatherReqRef.current;
    if (manual) setRefreshing(true);
    setLoading(true);
    try {
      const next = await fetchWeather(manual);
      if (requestId !== weatherReqRef.current) return;
      setWeather(next);
      setError(null);
    } catch (err) {
      if (requestId !== weatherReqRef.current) return;
      setError(
        err instanceof Error ? err.message : 'Unable to load the weather forecast.',
      );
    } finally {
      if (requestId === weatherReqRef.current) {
        setLoading(false);
        if (manual) setRefreshing(false);
      }
    }
  }, []);

  const loadRadar = useCallback(async () => {
    const requestId = ++radarReqRef.current;
    setRadarLoading(true);
    try {
      const next = await fetchWeatherRadar();
      if (requestId !== radarReqRef.current) return;
      lastRadarAtRef.current = Date.now();
      setRadar(next);
    } catch {
      // RadarMap renders its own fallback state when radar data is missing.
    } finally {
      if (requestId === radarReqRef.current) setRadarLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    const [weatherResult, radarResult] = await Promise.allSettled([
      fetchWeather(true),
      fetchWeatherRadar(true),
    ]);
    weatherReqRef.current += 1;
    radarReqRef.current += 1;
    if (weatherResult.status === 'fulfilled') {
      setWeather(weatherResult.value);
      setError(null);
    } else {
      setError(
        weatherResult.reason instanceof Error
          ? weatherResult.reason.message
          : 'Unable to load the weather forecast.',
      );
    }
    if (radarResult.status === 'fulfilled') {
      lastRadarAtRef.current = Date.now();
      setRadar(radarResult.value);
    }
    setLoading(false);
    setRadarLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void loadWeather(false);
    const interval = window.setInterval(() => {
      void loadWeather(false);
      if (modalOpen) void loadRadar();
    }, 5 * 60_000);
    return () => window.clearInterval(interval);
  }, [loadWeather, loadRadar, modalOpen]);

  const openModal = () => {
    setModalOpen(true);
    const isStale = Date.now() - lastRadarAtRef.current > 5 * 60_000;
    if ((!radar || isStale) && !radarLoading) void loadRadar();
  };

  const closeModal = () => {
    setModalOpen(false);
  };

  const current = weather?.current ?? null;
  const today = weather?.daily[0] ?? null;
  const daily = (weather?.daily ?? []).slice(0, 4);

  return (
    <>
      <section aria-label="Weather and forecast" className={CARD_CLASS}>
        <CardHeader
          icon={<CloudSun size={17} strokeWidth={1.9} />}
          title="Weather & Forecast"
          badge={false}
          right={
            <button
              type="button"
              onClick={openModal}
              className="inline-flex h-11 min-h-[44px] shrink-0 items-center gap-1 rounded-[12px] border border-white/20 bg-white/[0.12] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
            >
              See more
              <ChevronRight aria-hidden="true" size={15} strokeWidth={2} />
            </button>
          }
        />
        {loading && !weather ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-white/70">
            <Loader2 aria-hidden="true" size={16} className="animate-spin" />
            Loading weather…
          </div>
        ) : !weather || !current ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-2 text-center">
            <CloudSun aria-hidden="true" size={22} className="text-white/45" />
            <p className="text-sm font-semibold text-white">Weather unavailable</p>
            <p className="line-clamp-2 max-w-[240px] break-words text-xs text-white/65">
              {error ?? 'Unable to load the weather forecast.'}
            </p>
            <button
              type="button"
              onClick={() => void loadWeather(false)}
              className={`mt-1 min-h-[44px] rounded-[12px] px-4 text-sm font-semibold transition-colors duration-fast ${GHOST_BUTTON_CLASS}`}
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <p className="text-[36px] font-light leading-none tabular-nums text-white">
                  {Math.round(current.temperature)}°{weather.unit}
                </p>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <ConditionIcon
                      kind={current.condition}
                      size={22}
                      strokeWidth={1.8}
                      className="shrink-0 text-white"
                    />
                    <span className="truncate text-[12px] font-semibold leading-none text-white">
                      {current.conditionLabel}
                    </span>
                  </div>
                  <span className="max-w-[150px] truncate rounded-full border border-white/[0.10] bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium leading-none text-white/70">
                    {weather.locationName}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-right text-[11px] leading-none text-white/65">
                <span className="whitespace-nowrap">
                  Feels{' '}
                  <span className="font-semibold text-white/90">
                    {Math.round(current.feelsLike)}°
                  </span>
                </span>
                {today && (
                  <span className="whitespace-nowrap">
                    H:{' '}
                    <span className="font-semibold text-white/90">
                      {Math.round(today.tempHigh)}°
                    </span>{' '}
                    L:{' '}
                    <span className="font-semibold text-white/90">
                      {Math.round(today.tempLow)}°
                    </span>
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <span className="flex min-w-0 items-center justify-center gap-1 rounded-[10px] border border-white/[0.08] bg-white/[0.06] px-1 py-1 text-[10px] leading-none text-white/65">
                <Droplets
                  aria-hidden="true"
                  size={12}
                  strokeWidth={2}
                  className="shrink-0 text-white/70"
                />
                <span className="truncate">Humidity</span>
                <span className="shrink-0 font-semibold tabular-nums text-white">
                  {Math.round(current.humidity)}%
                </span>
              </span>
              <span className="flex min-w-0 items-center justify-center gap-1 rounded-[10px] border border-white/[0.08] bg-white/[0.06] px-1 py-1 text-[10px] leading-none text-white/65">
                <Wind
                  aria-hidden="true"
                  size={12}
                  strokeWidth={2}
                  className="shrink-0 text-white/70"
                />
                <span className="truncate">Wind</span>
                <span className="shrink-0 font-semibold tabular-nums text-white">
                  {Math.round(current.windSpeed)} {current.windUnit}
                </span>
              </span>
              <span className="flex min-w-0 items-center justify-center gap-1 rounded-[10px] border border-white/[0.08] bg-white/[0.06] px-1 py-1 text-[10px] leading-none text-white/65">
                <CloudRain
                  aria-hidden="true"
                  size={12}
                  strokeWidth={2}
                  className="shrink-0 text-white/70"
                />
                <span className="truncate">Precip</span>
                <span className="shrink-0 font-semibold tabular-nums text-white">
                  {Math.round(current.precipitationProbability)}%
                </span>
              </span>
            </div>

            {daily.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-white/60">
                No daily forecast available.
              </p>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {daily.map((day, index) => {
                  const isToday =
                    index === 0 || day.dayLabel.trim().toLowerCase() === 'today';
                  return (
                    <div
                      key={`${day.date}-${index}`}
                      className={`flex min-w-0 flex-col items-center gap-0.5 rounded-[12px] border px-1 py-1.5 text-center ${
                        isToday
                          ? 'border-[#04b488]/60 bg-[#04b488]/10'
                          : 'border-white/[0.10] bg-white/[0.07]'
                      }`}
                    >
                      <span
                        className={`text-[11px] font-semibold leading-none ${
                          isToday ? 'text-[#6ee7c8]' : 'text-white'
                        }`}
                      >
                        {day.dayLabel}
                      </span>
                      <ConditionIcon
                        kind={day.condition}
                        size={16}
                        className="my-0.5 text-white"
                      />
                      <span className="whitespace-nowrap text-[12px] font-semibold leading-none tabular-nums text-white">
                        {Math.round(day.tempHigh)}°{' '}
                        <span className="font-normal text-white/55">
                          / {Math.round(day.tempLow)}°
                        </span>
                      </span>
                      <span className="flex items-center gap-0.5 text-[10px] leading-none tabular-nums text-white/60">
                        <Droplets aria-hidden="true" size={9} strokeWidth={2} />
                        {Math.round(day.precipitationProbability)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
      <WeatherModal
        open={modalOpen}
        weather={weather}
        radar={radar}
        loading={loading}
        radarLoading={radarLoading}
        refreshing={refreshing}
        error={error}
        onRefresh={() => void refreshAll()}
        onClose={closeModal}
      />
    </>
  );
}

function ClimateCard() {
  const [lightsOn, setLightsOn] = useState(true);

  return (
    <section aria-label="Home climate and lights" className={CARD_CLASS}>
      <CardHeader icon={<Home size={17} strokeWidth={1.9} />} title="Home Climate & Lights" />
      <div className="flex min-h-0 flex-1 flex-col justify-around gap-2">
        <div
          className={`flex items-center justify-between rounded-[12px] px-3 py-2 transition-colors duration-fast ${TILE_CLASS}`}
        >
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-white">Living Room</p>
            <p className="text-xs text-white/70">Thermostat set 70°F</p>
          </div>
          <span className="text-2xl font-semibold tabular-nums text-white">71°F</span>
        </div>
        <div
          className={`flex items-center justify-between rounded-[12px] px-3 py-1.5 transition-colors duration-fast ${TILE_CLASS}`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Lightbulb
              aria-hidden="true"
              size={17}
              strokeWidth={1.9}
              className="text-white"
            />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-white">Kitchen Lights</p>
              <p className="text-xs text-white/70">{lightsOn ? 'On' : 'Off'} · local only</p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={lightsOn}
            aria-label="Kitchen Lights toggle"
            onClick={() => setLightsOn((prev) => !prev)}
            className="flex min-h-[44px] min-w-[64px] shrink-0 items-center justify-center rounded-[12px]"
          >
            <span
              className={`relative flex h-7 w-12 items-center rounded-full border transition-colors duration-fast ${
                lightsOn
                  ? 'border-[#04b488] bg-[#04b488]'
                  : 'border-white/20 bg-white/[0.12]'
              }`}
            >
              <span
                className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow-sm transition-all duration-fast ${
                  lightsOn ? 'left-[24px]' : 'left-[3px]'
                }`}
              />
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

function GroceryCard() {
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const toggle = (id: string) => {
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section aria-label="Family notes and grocery quick list" className={CARD_CLASS}>
      <CardHeader
        icon={<ShoppingCart size={17} strokeWidth={1.9} />}
        title="Notes & Grocery List"
      />
      <ul className="flex min-h-0 flex-1 flex-col justify-center">
        {INITIAL_GROCERIES.map((item) => {
          const isChecked = Boolean(checked[item.id]);
          return (
            <li key={item.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={isChecked}
                onClick={() => toggle(item.id)}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[8px] px-1 text-left transition-colors duration-fast hover:bg-white/[0.07] active:bg-white/[0.12]"
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] border ${
                    isChecked
                      ? 'border-[#04b488] bg-[#04b488] text-white'
                      : 'border-white/30 bg-white/[0.06] text-transparent'
                  }`}
                >
                  <Check aria-hidden="true" size={15} strokeWidth={2.5} />
                </span>
                <span
                  className={`min-w-0 flex-1 truncate text-sm ${
                    isChecked ? 'text-white/50 line-through' : 'text-white'
                  }`}
                >
                  {item.label}
                </span>
                <span className="shrink-0 text-xs text-white/70">{item.qty}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ChoresCard() {
  const [done, setDone] = useState<Record<string, boolean>>({ dishes: true });

  const toggle = (id: string) => {
    setDone((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const completedCount = INITIAL_CHORES.filter((chore) => done[chore.id]).length;
  const percent = Math.round((completedCount / INITIAL_CHORES.length) * 100);

  return (
    <section aria-label="Daily chores and routines" className={CARD_CLASS}>
      <CardHeader
        icon={<ClipboardList size={17} strokeWidth={1.9} />}
        title="Daily Chores & Routines"
      />
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-1">
        <div className="mb-1">
          <div className="mb-1 flex items-center justify-between text-xs font-semibold text-white">
            <span>
              {completedCount} of {INITIAL_CHORES.length} done
            </span>
            <span className="tabular-nums">{percent}%</span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.12]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Chores progress"
          >
            <div
              className="h-full rounded-full bg-[#04b488] transition-all duration-base"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
        <ul className="flex flex-col">
          {INITIAL_CHORES.map((chore) => {
            const isDone = Boolean(done[chore.id]);
            return (
              <li key={chore.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  onClick={() => toggle(chore.id)}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-[8px] px-1 text-left transition-colors duration-fast hover:bg-white/[0.07] active:bg-white/[0.12]"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                      isDone
                        ? 'border-[#04b488] bg-[#04b488] text-white'
                        : 'border-white/30 bg-white/[0.06] text-transparent'
                    }`}
                  >
                    <Check aria-hidden="true" size={14} strokeWidth={2.5} />
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate text-sm ${
                      isDone ? 'text-white/50 line-through' : 'text-white'
                    }`}
                  >
                    {chore.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function NewsStoryThumb({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[10px] border border-white/[0.10] bg-white/[0.06] text-white/45"
      >
        <Newspaper size={14} strokeWidth={1.7} />
        <span className="h-[2px] w-4 rounded-full bg-white/20" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-10 w-10 shrink-0 rounded-[10px] border border-white/[0.10] object-cover"
    />
  );
}

function NewsSkeletonRows() {
  return (
    <div
      role="status"
      aria-label="Loading news headlines"
      className="relative flex min-h-0 flex-1 flex-col divide-y divide-white/[0.08] overflow-hidden rounded-[14px] border border-white/[0.10] bg-white/[0.04]"
    >
      {[0, 1, 2].map((slot) => (
        <div key={slot} className="flex min-h-0 flex-1 items-center gap-2.5 px-2.5 py-1.5">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-[10px] border border-white/[0.08] bg-white/[0.10]" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <div className="h-2 w-14 animate-pulse rounded-full bg-[#04b488]/30" />
              <div className="h-2 w-9 animate-pulse rounded-full bg-white/[0.10]" />
            </div>
            <div className="h-3 w-11/12 animate-pulse rounded-full bg-white/[0.16]" />
            <div className="h-2 w-3/4 animate-pulse rounded-full bg-white/[0.08]" />
          </div>
          <div className="h-8 w-8 shrink-0 animate-pulse rounded-[10px] bg-white/[0.08]" />
        </div>
      ))}
    </div>
  );
}

function NewsCard() {
  const [news, setNews] = useState<NewsFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});

  const load = useCallback(async (manual: boolean) => {
    if (manual) setRefreshing(true);
    try {
      const next = await fetchNews(manual);
      setNews(next);
    } catch {
      // Keep the last known headlines; the modal surfaces any refresh error.
    } finally {
      if (manual) setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const interval = window.setInterval(() => {
      void load(false);
    }, 5 * 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const topArticles = (news?.articles ?? [])
    .slice()
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 3);

  const savedCount = topArticles.filter((article) => savedIds[article.id]).length;

  const toggleSaved = (articleId: string) => {
    setSavedIds((prev) => ({ ...prev, [articleId]: !prev[articleId] }));
  };

  const openModal = (articleId: string | null) => {
    setSelectedArticleId(articleId);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setSelectedArticleId(null);
  };

  return (
    <>
      <section aria-label="News headlines" className={CARD_CLASS}>
        <CardHeader
          icon={<Newspaper size={17} strokeWidth={1.9} />}
          title="News"
          badge={false}
          right={
            <div className="flex shrink-0 items-center gap-1.5">
              {savedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#04b488]/45 bg-[#04b488]/15 px-2 py-0.5 text-[10px] font-semibold text-[#7ff0d3]">
                  <Bookmark aria-hidden="true" size={10} className="fill-current" />
                  {savedCount} saved
                </span>
              )}
              <button
                type="button"
                onClick={() => openModal(null)}
                className="inline-flex h-11 min-h-[44px] shrink-0 items-center gap-1 rounded-[12px] border border-white/20 bg-white/[0.12] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
              >
                See more
                <ChevronRight aria-hidden="true" size={15} strokeWidth={2} />
              </button>
            </div>
          }
        />
        {loading && !news ? (
          <NewsSkeletonRows />
        ) : topArticles.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 rounded-[14px] border border-white/[0.10] bg-white/[0.04] px-2 text-center">
            <Newspaper aria-hidden="true" size={22} className="text-white/45" />
            <p className="text-sm text-white/75">
              No news sources enabled — enable in Admin
            </p>
          </div>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-white/[0.10] bg-white/[0.04]">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1 top-0.5 font-mono text-[9px] leading-none text-white/25 select-none"
            >
              +
            </span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1 top-0.5 font-mono text-[9px] leading-none text-white/25 select-none"
            >
              +
            </span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0.5 left-1 font-mono text-[9px] leading-none text-white/25 select-none"
            >
              +
            </span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0.5 right-1 font-mono text-[9px] leading-none text-white/25 select-none"
            >
              +
            </span>
            <ul className="flex min-h-0 flex-1 flex-col divide-y divide-white/[0.08]">
              {topArticles.map((article) => {
                const relative = formatRelativeTime(article.publishedAt);
                const isSaved = Boolean(savedIds[article.id]);
                return (
                  <li key={article.id} className="flex min-h-0 flex-1 items-center gap-1 pr-1">
                    <button
                      type="button"
                      onClick={() => openModal(article.id)}
                      className="flex h-full min-h-[44px] min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1 text-left transition-colors duration-fast hover:bg-white/[0.06] active:bg-white/[0.10]"
                    >
                      <NewsStoryThumb src={article.imageUrl} />
                      <span className="flex min-w-0 flex-1 flex-col justify-center">
                        <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase leading-tight tracking-wider text-white/55">
                          <span className="truncate text-[#7ff0d3]">{article.sourceName}</span>
                          {relative ? (
                            <span className="shrink-0 font-normal normal-case text-white/45">
                              · {relative}
                            </span>
                          ) : null}
                        </span>
                        <span className="truncate text-[12.5px] font-semibold leading-tight text-white">
                          {article.title}
                        </span>
                        {article.summary ? (
                          <span className="truncate text-[11px] leading-tight text-white/55">
                            {article.summary}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSaved(article.id)}
                      aria-pressed={isSaved}
                      aria-label={isSaved ? `Unsave ${article.title}` : `Save ${article.title}`}
                      className={`flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] transition-colors duration-fast ${
                        isSaved
                          ? 'bg-[#04b488]/20 text-[#7ff0d3] hover:bg-[#04b488]/30'
                          : 'text-white/45 hover:bg-white/[0.08] hover:text-white/80 active:bg-white/[0.14]'
                      }`}
                    >
                      <Bookmark
                        aria-hidden="true"
                        size={15}
                        strokeWidth={1.9}
                        className={isSaved ? 'fill-current' : undefined}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
      <NewsModal
        open={modalOpen}
        initialArticleId={selectedArticleId}
        news={news}
        loading={loading}
        refreshing={refreshing}
        onRefresh={() => void load(true)}
        onClose={closeModal}
      />
    </>
  );
}

function HealthCard() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (manual: boolean) => {
    if (manual) setRefreshing(true);
    try {
      const next = await fetchHealth();
      setHealth(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load health');
    } finally {
      if (manual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const interval = window.setInterval(() => {
      void load(false);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const system = health?.system ?? null;
  const memPercent = system ? Math.max(0, Math.min(100, system.memoryPercent)) : 0;
  const uptime = system ? formatUptime(system.uptimeSeconds) : '—';

  return (
    <section aria-label="SBC kiosk health" className={CARD_CLASS}>
      <CardHeader
        icon={<Server size={17} strokeWidth={1.9} />}
        title="SBC Kiosk Health"
        badge={false}
        right={
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/75">
              Live
            </span>
            <button
              type="button"
              aria-label="Refresh kiosk health"
              onClick={() => void load(true)}
              disabled={refreshing}
              className={`flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] transition-colors duration-fast disabled:opacity-60 ${GHOST_BUTTON_CLASS}`}
            >
              <RefreshCw
                aria-hidden="true"
                size={17}
                strokeWidth={2}
                className={refreshing ? 'animate-spin' : undefined}
              />
            </button>
          </div>
        }
      />
      {error && !system ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
          <p className="text-sm text-white">Health unavailable</p>
          <p className="line-clamp-2 text-xs text-white/70">{error}</p>
          <button
            type="button"
            onClick={() => void load(true)}
            className={`mt-1 min-h-[44px] rounded-[12px] px-4 text-sm font-semibold transition-colors duration-fast ${GHOST_BUTTON_CLASS}`}
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-center gap-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-semibold text-white">
              <span>RAM</span>
              <span className="tabular-nums">
                {system ? `${system.memoryUsedMb} / ${system.memoryTotalMb} MB` : 'Loading…'}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.12]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(memPercent)}
              aria-label="Memory used"
            >
              <div
                className="h-full rounded-full bg-[#04b488] transition-all duration-base"
                style={{ width: `${memPercent}%` }}
              />
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <div
              className={`rounded-[12px] px-2.5 py-1.5 transition-colors duration-fast ${TILE_CLASS}`}
            >
              <dt className="text-white/70">Uptime</dt>
              <dd className="truncate text-sm font-semibold text-white">{uptime}</dd>
            </div>
            <div
              className={`rounded-[12px] px-2.5 py-1.5 transition-colors duration-fast ${TILE_CLASS}`}
            >
              <dt className="text-white/70">Node</dt>
              <dd className="truncate text-sm font-semibold text-white">
                {system?.nodeVersion ?? '—'}
              </dd>
            </div>
          </dl>
          <p className="truncate text-xs text-white/70">
            {health ? `Status: ${health.status}` : 'Checking kiosk status…'}
            {error ? ' · last refresh failed' : ''}
          </p>
        </div>
      )}
    </section>
  );
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export default function CardsPage() {
  return (
    <div className="kiosk-scroll h-full w-full bg-[#060809]/35 p-3">
      <div className="grid h-full min-h-0 grid-cols-3 grid-rows-[repeat(2,minmax(0,1fr))] gap-3 max-[860px]:h-auto max-[860px]:grid-cols-2 max-[860px]:grid-rows-none max-[860px]:auto-rows-[248px] max-[600px]:grid-cols-1 [@media(max-height:520px)]:h-auto [@media(max-height:520px)]:grid-rows-none [@media(max-height:520px)]:auto-rows-[248px]">
        <WeatherCard />
        <ClimateCard />
        <GroceryCard />
        <ChoresCard />
        <NewsCard />
        <HealthCard />
      </div>
    </div>
  );
}
