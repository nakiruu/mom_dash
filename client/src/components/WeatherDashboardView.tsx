import {
  CalendarDays,
  CircleAlert,
  Clock,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Loader2,
  RefreshCw,
  Sun,
  Wind,
  type LucideIcon,
} from 'lucide-react';
import RadarMap from './RadarMap';
import type {
  WeatherConditionKind,
  WeatherDailyItem,
  WeatherRadarResponse,
  WeatherResponse,
} from '../../../shared/types';

const CARD_CLASS =
  'rounded-[22px] border border-white/[0.12] bg-[#060809]/62 text-white backdrop-blur-xl shadow-[0_12px_32px_rgba(6,8,9,0.28)]';
const GHOST_BUTTON_CLASS =
  'border border-white/20 bg-white/[0.12] text-white hover:bg-white/[0.20] active:bg-white/[0.26]';
const HIDE_SCROLLBAR_CLASS = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

const CONDITION_ICONS: Record<WeatherConditionKind, LucideIcon> = {
  clear: Sun,
  'partly-cloudy': CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  rain: CloudRain,
  snow: CloudSnow,
  storm: CloudLightning,
};

export function ConditionIcon({
  kind,
  size,
  strokeWidth = 1.9,
  className,
}: {
  kind: WeatherConditionKind;
  size: number;
  strokeWidth?: number;
  className?: string;
}) {
  const Icon = CONDITION_ICONS[kind] ?? Cloud;
  return <Icon aria-hidden="true" size={size} strokeWidth={strokeWidth} className={className} />;
}

function uvLabel(uvIndex: number): string {
  if (uvIndex < 3) return 'Low';
  if (uvIndex < 6) return 'Moderate';
  if (uvIndex < 8) return 'High';
  if (uvIndex < 11) return 'Very High';
  return 'Extreme';
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function isTodayItem(day: WeatherDailyItem, index: number): boolean {
  return index === 0 || day.dayLabel.trim().toLowerCase() === 'today';
}

function MiniStat({
  icon: Icon,
  label,
  value,
  unit,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[12px] border border-white/[0.08] bg-white/[0.06] px-2 py-1.5">
      <span className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-white/55">
        <Icon aria-hidden="true" size={11} strokeWidth={2} className="shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <span className="flex items-baseline gap-1 leading-none">
        <span className="text-[15px] font-semibold tabular-nums text-white">{value}</span>
        {unit && <span className="truncate text-[10px] font-normal text-white/60">{unit}</span>}
      </span>
    </div>
  );
}

function DayRow({
  day,
  isToday,
  weekMin,
  span,
}: {
  day: WeatherDailyItem;
  isToday: boolean;
  weekMin: number;
  span: number;
}) {
  const leftPct = clampPct(((day.tempLow - weekMin) / span) * 100);
  const rawWidthPct = clampPct(((day.tempHigh - day.tempLow) / span) * 100);
  const widthPct = Math.max(6, Math.min(100 - leftPct, rawWidthPct));

  return (
    <div
      className={`flex shrink-0 items-center gap-2 rounded-[12px] border px-2 py-1 ${
        isToday ? 'border-[#04b488]/60 bg-[#04b488]/10' : 'border-transparent'
      }`}
      aria-label={`${day.dayLabel}: ${day.conditionLabel}, low ${Math.round(day.tempLow)}°, high ${Math.round(day.tempHigh)}°, ${formatPercent(day.precipitationProbability)} chance of precipitation`}
    >
      <span
        className={`w-[34px] shrink-0 truncate text-[12px] font-semibold leading-none ${
          isToday ? 'text-[#6ee7c8]' : 'text-white'
        }`}
      >
        {day.dayLabel}
      </span>
      <ConditionIcon kind={day.condition} size={16} className="shrink-0 text-white" />
      <span className="flex w-[36px] shrink-0 items-center gap-0.5 text-[10px] leading-none tabular-nums text-white/60">
        <Droplets aria-hidden="true" size={10} strokeWidth={2} className="shrink-0" />
        {formatPercent(day.precipitationProbability)}
      </span>
      <span className="w-[24px] shrink-0 text-right text-[11px] leading-none tabular-nums text-white/60">
        {Math.round(day.tempLow)}°
      </span>
      <div
        className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.12]"
        aria-hidden="true"
      >
        <div
          className="absolute inset-y-0 rounded-full bg-[#04b488]"
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
        />
      </div>
      <span className="w-[24px] shrink-0 text-right text-[11px] font-semibold leading-none tabular-nums text-white">
        {Math.round(day.tempHigh)}°
      </span>
    </div>
  );
}

export interface WeatherDashboardViewProps {
  weather: WeatherResponse | null;
  radar: WeatherRadarResponse | null;
  loading: boolean;
  radarLoading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  variant?: 'page' | 'modal';
}

export default function WeatherDashboardView({
  weather,
  radar,
  loading,
  radarLoading,
  refreshing,
  error,
  onRefresh,
  variant = 'page',
}: WeatherDashboardViewProps) {
  const isModal = variant === 'modal';

  if (loading && !weather) {
    return (
      <div
        className={`flex h-full min-h-0 w-full flex-col items-center justify-center gap-2 p-3 text-sm text-white/70 ${
          isModal ? 'bg-transparent' : 'bg-[#060809]/35'
        }`}
      >
        <Loader2 aria-hidden="true" size={22} className="animate-spin" />
        Loading forecast…
      </div>
    );
  }

  if (!weather) {
    return (
      <div
        role="alert"
        className={`flex h-full min-h-0 w-full flex-col items-center justify-center gap-2 p-3 px-4 text-center text-white ${
          isModal ? 'bg-transparent' : 'bg-[#060809]/35'
        }`}
      >
        <CircleAlert aria-hidden="true" size={26} className="text-red-300" />
        <p className="text-sm font-semibold">Weather unavailable</p>
        <p className="max-w-[420px] break-words text-xs text-white/65">
          {error ?? 'Unable to load the weather forecast.'}
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className={`mt-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] px-5 text-sm font-semibold transition-colors duration-fast ${GHOST_BUTTON_CLASS}`}
        >
          <RefreshCw aria-hidden="true" size={15} strokeWidth={2} />
          Retry
        </button>
      </div>
    );
  }

  const { current, unit } = weather;
  const hourly = weather.hourly.slice(0, 24);
  const daily = weather.daily.slice(0, 7);
  const today = daily[0] ?? null;
  const weekMin = daily.length > 0 ? Math.min(...daily.map((day) => day.tempLow)) : 0;
  const weekMax = daily.length > 0 ? Math.max(...daily.map((day) => day.tempHigh)) : 0;
  const span = Math.max(1, weekMax - weekMin);

  return (
    <div
      className={`grid h-full min-h-0 w-full grid-cols-12 overflow-hidden text-white ${
        isModal ? 'gap-2.5 bg-transparent p-2.5' : 'gap-3 bg-[#060809]/35 p-3'
      }`}
    >
      {/* Left column: current conditions, hourly strip, 7-day forecast */}
      <div className="col-span-5 flex min-h-0 flex-col gap-2.5">
        <section aria-label="Current weather" className={`${CARD_CLASS} shrink-0 p-3`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[16px] font-semibold leading-none text-white">
                {weather.locationName}
              </h1>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white ${
                  weather.demoMode
                    ? 'border-white/20 bg-white/[0.08]'
                    : 'border-[#04b488]/50 bg-[#04b488]/20'
                }`}
              >
                {weather.demoMode ? 'Demo' : 'Live'}
              </span>
            </div>
            {!isModal && (
              <button
                type="button"
                aria-label="Refresh weather forecast"
                title="Refresh weather forecast"
                onClick={onRefresh}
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
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <p className="text-[44px] font-light leading-none tracking-tight tabular-nums text-white">
                {Math.round(current.temperature)}°{unit}
              </p>
              <div className="flex min-w-0 flex-col gap-1">
                <ConditionIcon
                  kind={current.condition}
                  size={24}
                  strokeWidth={1.8}
                  className="shrink-0 text-white"
                />
                <span className="truncate text-[12px] font-semibold leading-none text-white">
                  {current.conditionLabel}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5 text-right text-[11px] leading-none text-white/65">
              <span className="whitespace-nowrap">
                Feels like{' '}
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

          <div className="mt-2 grid grid-cols-4 gap-1.5">
            <MiniStat icon={Droplets} label="Humidity" value={formatPercent(current.humidity)} />
            <MiniStat
              icon={Wind}
              label="Wind"
              value={String(Math.round(current.windSpeed))}
              unit={current.windUnit}
            />
            <MiniStat
              icon={CloudRain}
              label="Precip"
              value={formatPercent(current.precipitationProbability)}
            />
            <MiniStat
              icon={Sun}
              label="UV"
              value={String(Math.round(current.uvIndex))}
              unit={uvLabel(current.uvIndex)}
            />
          </div>
        </section>

        <section aria-label="Hourly forecast" className={`${CARD_CLASS} shrink-0 p-2.5`}>
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/60">
            <Clock aria-hidden="true" size={12} strokeWidth={2} />
            Hourly Forecast
          </div>
          {hourly.length === 0 ? (
            <p className="py-2 text-[12px] text-white/60">No hourly data available.</p>
          ) : (
            <div
              className={`kiosk-scroll-x flex gap-1.5 ${HIDE_SCROLLBAR_CLASS}`}
              data-no-swipe="true"
              role="list"
              aria-label="Upcoming hours"
            >
              {hourly.map((item, index) => (
                <div
                  key={`${item.time}-${index}`}
                  role="listitem"
                  className="flex w-[60px] shrink-0 flex-col items-center gap-0.5 rounded-[12px] border border-white/[0.08] bg-white/[0.06] px-1 py-1 text-white"
                >
                  <span className="whitespace-nowrap text-[10px] font-semibold leading-none text-white/65">
                    {item.label}
                  </span>
                  <ConditionIcon kind={item.condition} size={16} className="text-white" />
                  <span className="text-[13px] font-semibold leading-none tabular-nums text-white">
                    {Math.round(item.temperature)}°
                  </span>
                  <span className="flex items-center gap-0.5 text-[9px] leading-none tabular-nums text-white/60">
                    <Droplets aria-hidden="true" size={9} strokeWidth={2} />
                    {formatPercent(item.precipitationProbability)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          aria-label="7-day forecast"
          className={`${CARD_CLASS} flex min-h-0 flex-1 flex-col p-2.5`}
        >
          <div className="mb-1 flex shrink-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/60">
            <CalendarDays aria-hidden="true" size={12} strokeWidth={2} />
            7-Day Forecast
          </div>
          {daily.length === 0 ? (
            <p className="flex flex-1 items-center justify-center text-[12px] text-white/60">
              No daily forecast available.
            </p>
          ) : (
            <div
              className={`kiosk-scroll flex min-h-0 flex-1 flex-col gap-0.5 ${HIDE_SCROLLBAR_CLASS}`}
              role="list"
              aria-label="Daily forecast"
            >
              {daily.map((day, index) => (
                <div key={`${day.date}-${index}`} role="listitem">
                  <DayRow
                    day={day}
                    isToday={isTodayItem(day, index)}
                    weekMin={weekMin}
                    span={span}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Right column: interactive animated weather radar */}
      <section aria-label="Weather radar" className="col-span-7 flex min-h-0 flex-col">
        <RadarMap
          radar={radar}
          loading={radarLoading}
          onRefresh={onRefresh}
          refreshing={refreshing}
          windSpeed={current.windSpeed}
          windDirectionDeg={current.windDirectionDeg}
          className="h-full min-h-0 flex-1"
        />
      </section>
    </div>
  );
}
