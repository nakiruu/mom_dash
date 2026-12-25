import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import {
  CloudSun,
  Move,
  RefreshCw,
  Sunrise,
  Utensils,
  Wind,
} from 'lucide-react';
import EventModal from '../components/EventModal';
import {
  fetchCalendar,
  fetchDolphinsStatus,
  updateCalendarEvent,
} from '../api/client';
import type {
  CalendarAccountSummary,
  CalendarEventItem,
  CalendarResponse,
  DolphinsGameStatus,
} from '../../../shared/types';

const AUTO_REFRESH_MS = 300_000;
const MAX_VISIBLE_EVENTS = 3;
const MAX_MULTI_DAY_LANES = 2;
const MULTI_DAY_LANE_PX = 22;
const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const EMPTY_EVENTS: CalendarEventItem[] = [];
const EMPTY_ACCOUNTS: CalendarAccountSummary[] = [];

type ModalState =
  | { kind: 'event'; event: CalendarEventItem }
  | { kind: 'day'; dateKey: string }
  | null;

interface CalendarDay {
  date: Date;
  dateKey: string;
  dayNumber: number;
  isToday: boolean;
  isMonthStart: boolean;
}

interface MultiDaySegment {
  event: CalendarEventItem;
  startCol: number;
  endCol: number;
  lane: number;
  continuesFromPrevWeek: boolean;
  continuesToNextWeek: boolean;
}

interface WeekModel {
  key: string;
  days: CalendarDay[];
  visibleSegments: MultiDaySegment[];
  reservedLanesByCol: number[];
  hiddenMultiDayByCol: number[];
}

function parseEventDate(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const local = new Date(year, month - 1, day);
    return Number.isNaN(local.getTime()) ? null : local;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateKeyOf(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

interface EventSpan {
  startKey: string;
  endKey: string;
  isMultiDay: boolean;
}

function eventSpan(event: CalendarEventItem): EventSpan | null {
  const start = parseEventDate(event.start);
  if (!start) {
    return null;
  }
  const startKey = dateKeyOf(start);
  const end = parseEventDate(event.end) ?? start;
  let inclusiveEnd = end;
  const isMidnight =
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getSeconds() === 0 &&
    end.getMilliseconds() === 0;
  if (isMidnight && end.getTime() > start.getTime()) {
    inclusiveEnd = new Date(end);
    inclusiveEnd.setDate(inclusiveEnd.getDate() - 1);
  }
  let endKey = dateKeyOf(inclusiveEnd);
  if (endKey < startKey) {
    endKey = startKey;
  }
  return { startKey, endKey, isMultiDay: endKey > startKey };
}

function spanDurationMs(span: EventSpan | null): number {
  if (!span) {
    return 0;
  }
  const start = parseEventDate(span.startKey);
  const end = parseEventDate(span.endKey);
  if (!start || !end) {
    return 0;
  }
  return end.getTime() - start.getTime();
}

function eventOccursOnDateKey(
  event: CalendarEventItem,
  dateKey: string,
): boolean {
  const span = eventSpan(event);
  if (!span) {
    return false;
  }
  return dateKey >= span.startKey && dateKey <= span.endKey;
}

function compareEvents(a: CalendarEventItem, b: CalendarEventItem): number {
  const spanA = eventSpan(a);
  const spanB = eventSpan(b);
  const rankOf = (event: CalendarEventItem, span: EventSpan | null): number => {
    if (event.allDay) {
      return 0;
    }
    if (span?.isMultiDay) {
      return 1;
    }
    return 2;
  };
  const rankDiff = rankOf(a, spanA) - rankOf(b, spanB);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const startA = parseEventDate(a.start)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const startB = parseEventDate(b.start)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (startA !== startB) {
    return startA - startB;
  }
  const endA = parseEventDate(a.end)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const endB = parseEventDate(b.end)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (endA !== endB) {
    return endA - endB;
  }
  return a.id.localeCompare(b.id);
}

function formatClock(date: Date): string {
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours12}:${minutes}`;
}

function formatMeridiem(date: Date): string {
  return date.getHours() < 12 ? 'AM' : 'PM';
}

function formatHeaderDate(date: Date): string {
  const weekday = date
    .toLocaleDateString('en-US', { weekday: 'long' })
    .toUpperCase();
  const month = date
    .toLocaleDateString('en-US', { month: 'short' })
    .toUpperCase();
  return `${weekday} · ${month} ${date.getDate()}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatUpNextWhen(event: CalendarEventItem, now: Date): string {
  const start = parseEventDate(event.start);
  if (!start) {
    return '';
  }
  const todayStart = startOfLocalDay(now);
  const tomorrowStart = new Date(
    todayStart.getFullYear(),
    todayStart.getMonth(),
    todayStart.getDate() + 1,
  );
  const startDay = startOfLocalDay(start);
  const displayDay =
    event.allDay && startDay.getTime() < todayStart.getTime()
      ? todayStart
      : startDay;

  let dayLabel: string;
  if (displayDay.getTime() === todayStart.getTime()) {
    dayLabel = 'Today';
  } else if (displayDay.getTime() === tomorrowStart.getTime()) {
    dayLabel = 'Tomorrow';
  } else {
    dayLabel = displayDay.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  }

  if (event.allDay) {
    return `${dayLabel} · All day`;
  }
  const time = start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${dayLabel} · ${time}`;
}

function formatCompactTime(date: Date): string {
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const meridiem = hours24 < 12 ? 'a' : 'p';
  return `${hours12}:${minutes}${meridiem}`;
}

function formatDayLongDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

const WHITE_LOGO_CLASS = 'h-4 w-4 shrink-0 object-contain brightness-0 invert';

function formatCountdownBadge(minutes: number): string {
  const clamped = Math.max(0, minutes);
  if (clamped === 0) return 'NOW';
  if (clamped >= 60) {
    const hrs = Math.floor(clamped / 60);
    const mins = clamped % 60;
    return mins > 0 ? `IN ${hrs}H ${mins}M` : `IN ${hrs}H`;
  }
  return `IN ${clamped}M`;
}

function DolphinsSidebarWidget({
  game,
  now,
}: {
  game: DolphinsGameStatus;
  now: Date;
}) {
  const { dolphins, opponent } = game;
  if (!dolphins || !opponent) return null;

  let statusText: string | null = null;
  let isLive = false;
  let leftValue: string | number;
  let rightValue: string | number;

  if (game.status === 'live') {
    isLive = true;
    statusText = game.clockDetail?.trim() || 'LIVE';
    leftValue = dolphins.score;
    rightValue = opponent.score;
  } else if (game.status === 'upcoming') {
    let minutes: number | null = null;
    if (game.kickoffIso) {
      const kickoff = new Date(game.kickoffIso).getTime();
      if (!Number.isNaN(kickoff)) {
        minutes = Math.ceil((kickoff - now.getTime()) / 60_000);
      }
    }
    if (minutes === null && typeof game.minutesUntil === 'number') {
      minutes = game.minutesUntil;
    }
    if (minutes === null || minutes > 180 || minutes < -10) return null;
    statusText = formatCountdownBadge(minutes);
    leftValue = dolphins.abbreviation || dolphins.shortName;
    rightValue = opponent.abbreviation || opponent.shortName;
  } else {
    return null;
  }

  return (
    <div
      className="flex shrink-0 items-center gap-1.5 whitespace-nowrap leading-none text-white drop-shadow-[0_1px_4px_rgba(6,8,9,0.55)]"
      aria-label={
        isLive
          ? `Dolphins ${dolphins.score} versus ${opponent.shortName} ${opponent.score}${statusText ? `, ${statusText}` : ''}`
          : `Dolphins versus ${opponent.shortName} ${statusText.toLowerCase()}`
      }
    >
      {statusText ? (
        <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] tabular-nums text-white/85">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              isLive ? 'animate-pulse bg-[#04b488]' : 'bg-white/75'
            }`}
          />
          {statusText}
        </span>
      ) : null}
      <img
        src={dolphins.logoUrl}
        alt={dolphins.shortName}
        className={WHITE_LOGO_CLASS}
      />
      <span
        className={
          isLive
            ? 'text-[15px] font-medium tabular-nums'
            : 'text-[12.5px] font-semibold uppercase tracking-[0.04em] text-white/95'
        }
      >
        {leftValue}
      </span>
      <span className="text-[11px] font-semibold uppercase text-white/65">V</span>
      <span
        className={
          isLive
            ? 'text-[15px] font-medium tabular-nums'
            : 'text-[12.5px] font-semibold uppercase tracking-[0.04em] text-white/95'
        }
      >
        {rightValue}
      </span>
      <img
        src={opponent.logoUrl}
        alt={opponent.shortName}
        className={WHITE_LOGO_CLASS}
      />
    </div>
  );
}

export default function CalendarSplitPage() {
  const [now, setNow] = useState(() => new Date());
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [dolphinsGame, setDolphinsGame] = useState<DolphinsGameStatus | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [movingEvent, setMovingEvent] = useState<CalendarEventItem | null>(
    null,
  );
  const [isMovingEvent, setIsMovingEvent] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [draggingEventId, setDraggingEventId] = useState<string | null>(null);
  const [dragOverDateKey, setDragOverDateKey] = useState<string | null>(null);
  const [hiddenAccountIds, setHiddenAccountIds] = useState<Set<string>>(
    () => new Set(),
  );

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timeout = window.setTimeout(tick, 1000 - (Date.now() % 1000));
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, []);

  const loadCalendar = useCallback(
    async (showSkeleton: boolean, forceRefresh = false) => {
      if (showSkeleton) {
        setIsLoading(true);
      } else {
        setIsRefreshing(true);
      }
      try {
        const response = await fetchCalendar(forceRefresh);
        setData(response);
        setError(null);
      } catch (cause) {
        setError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Unable to load the calendar.',
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadCalendar(true);
    const interval = window.setInterval(() => {
      void loadCalendar(false);
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [loadCalendar]);

  useEffect(() => {
    let cancelled = false;
    const loadSports = () => {
      fetchDolphinsStatus()
        .then((status) => {
          if (!cancelled) setDolphinsGame(status);
        })
        .catch(() => {
          // Keep sidebar clean when offline.
        });
    };
    loadSports();
    const interval = window.setInterval(loadSports, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  const todayKey = dateKeyOf(now);

  const days = useMemo<CalendarDay[]>(() => {
    const [yearPart, monthPart, dayPart] = todayKey.split('-').map(Number);
    const year = yearPart ?? 1970;
    const month = monthPart ?? 1;
    const day = dayPart ?? 1;
    const todayDate = new Date(year, month - 1, day);
    const weekStart = new Date(
      year,
      month - 1,
      day - todayDate.getDay(),
    );
    return Array.from({ length: 28 }, (_, index) => {
      const date = new Date(
        weekStart.getFullYear(),
        weekStart.getMonth(),
        weekStart.getDate() + index,
      );
      const key = dateKeyOf(date);
      return {
        date,
        dateKey: key,
        dayNumber: date.getDate(),
        isToday: key === todayKey,
        isMonthStart: date.getDate() === 1 && index > 0,
      };
    });
  }, [todayKey]);

  const rangeTitle = useMemo(() => {
    const first = days[0];
    const last = days[days.length - 1];
    if (!first || !last) {
      return '';
    }
    const firstMonth = first.date.getMonth();
    const firstYear = first.date.getFullYear();
    const lastMonth = last.date.getMonth();
    const lastYear = last.date.getFullYear();
    if (firstMonth === lastMonth && firstYear === lastYear) {
      return first.date.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
    }
    const firstLabel = MONTH_SHORT[firstMonth] ?? '';
    const lastLabel = MONTH_SHORT[lastMonth] ?? '';
    return `${firstLabel} ${firstYear} – ${lastLabel} ${lastYear}`;
  }, [days]);

  const accounts = data?.accounts ?? EMPTY_ACCOUNTS;
  const events = data?.events ?? EMPTY_EVENTS;

  const modalEvent = useMemo<CalendarEventItem | null>(() => {
    if (!modal || modal.kind !== 'event') {
      return null;
    }
    return events.find((event) => event.id === modal.event.id) ?? modal.event;
  }, [events, modal]);

  const visibleEvents = useMemo(
    () => events.filter((event) => !hiddenAccountIds.has(event.accountId)),
    [events, hiddenAccountIds],
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const day of days) {
      const matching = visibleEvents
        .filter((event) => eventOccursOnDateKey(event, day.dateKey))
        .sort(compareEvents);
      if (matching.length > 0) {
        map.set(day.dateKey, matching);
      }
    }
    return map;
  }, [days, visibleEvents]);

  const weeks = useMemo<WeekModel[]>(() => {
    const chunks: CalendarDay[][] = [];
    for (let start = 0; start < days.length; start += 7) {
      chunks.push(days.slice(start, start + 7));
    }
    return chunks.map((weekDays) => {
      const firstDay = weekDays[0];
      const lastDay = weekDays[weekDays.length - 1];
      const weekStartKey = firstDay?.dateKey ?? '';
      const weekEndKey = lastDay?.dateKey ?? '';
      const rawSegments: Array<Omit<MultiDaySegment, 'lane'>> = [];

      for (const event of visibleEvents) {
        const span = eventSpan(event);
        if (!span || !span.isMultiDay) {
          continue;
        }
        if (span.endKey < weekStartKey || span.startKey > weekEndKey) {
          continue;
        }
        const continuesFromPrevWeek = span.startKey < weekStartKey;
        const continuesToNextWeek = span.endKey > weekEndKey;
        const foundStartCol = weekDays.findIndex(
          (day) => day.dateKey >= span.startKey,
        );
        const startCol = continuesFromPrevWeek
          ? 0
          : Math.max(0, foundStartCol);
        let endCol = 6;
        if (!continuesToNextWeek) {
          endCol = 0;
          for (let col = 0; col < weekDays.length; col++) {
            const colDay = weekDays[col];
            if (colDay && colDay.dateKey <= span.endKey) {
              endCol = col;
            }
          }
        }
        rawSegments.push({
          event,
          startCol,
          endCol,
          continuesFromPrevWeek,
          continuesToNextWeek,
        });
      }

      rawSegments.sort((a, b) => {
        const spanA = eventSpan(a.event);
        const spanB = eventSpan(b.event);
        const startA = spanA?.startKey ?? '';
        const startB = spanB?.startKey ?? '';
        if (startA !== startB) {
          return startA < startB ? -1 : 1;
        }
        const durationDiff = spanDurationMs(spanB) - spanDurationMs(spanA);
        if (durationDiff !== 0) {
          return durationDiff;
        }
        return a.event.id.localeCompare(b.event.id);
      });

      const laneIntervals: Array<Array<[number, number]>> = [];
      const segments: MultiDaySegment[] = [];
      for (const raw of rawSegments) {
        let lane = 0;
        while (true) {
          const intervals = laneIntervals[lane] ?? [];
          const collides = intervals.some(
            ([start, end]) => !(raw.endCol < start || raw.startCol > end),
          );
          if (!collides) {
            break;
          }
          lane++;
        }
        const intervals = laneIntervals[lane] ?? [];
        intervals.push([raw.startCol, raw.endCol]);
        laneIntervals[lane] = intervals;
        segments.push({ ...raw, lane });
      }

      const reservedLanesByCol = Array.from({ length: 7 }, () => 0);
      const hiddenMultiDayByCol = Array.from({ length: 7 }, () => 0);
      for (const segment of segments) {
        if (segment.lane < MAX_MULTI_DAY_LANES) {
          for (let col = segment.startCol; col <= segment.endCol; col++) {
            if (col >= 0 && col < 7) {
              reservedLanesByCol[col] = Math.max(
                reservedLanesByCol[col] ?? 0,
                segment.lane + 1,
              );
            }
          }
        } else {
          for (let col = segment.startCol; col <= segment.endCol; col++) {
            if (col >= 0 && col < 7) {
              hiddenMultiDayByCol[col] =
                (hiddenMultiDayByCol[col] ?? 0) + 1;
            }
          }
        }
      }

      return {
        key: weekStartKey,
        days: weekDays,
        visibleSegments: segments.filter(
          (segment) => segment.lane < MAX_MULTI_DAY_LANES,
        ),
        reservedLanesByCol,
        hiddenMultiDayByCol,
      };
    });
  }, [days, visibleEvents]);

  const modalDayEvents = useMemo(() => {
    if (!modal || modal.kind !== 'day') {
      return [];
    }
    return visibleEvents
      .filter((event) => eventOccursOnDateKey(event, modal.dateKey))
      .sort(compareEvents);
  }, [visibleEvents, modal]);

  const nextEvent = useMemo<CalendarEventItem | null>(() => {
    const nowMs = now.getTime();
    const todayStart = startOfLocalDay(now).getTime();
    let next: CalendarEventItem | null = null;
    let nextTime = Number.POSITIVE_INFINITY;
    for (const event of visibleEvents) {
      const start = parseEventDate(event.start);
      if (!start) {
        continue;
      }
      let candidate: number;
      if (event.allDay) {
        const end = parseEventDate(event.end) ?? start;
        const endOfDay = new Date(
          end.getFullYear(),
          end.getMonth(),
          end.getDate(),
          23,
          59,
          59,
          999,
        ).getTime();
        if (endOfDay < todayStart) {
          continue;
        }
        candidate = Math.max(start.getTime(), todayStart);
      } else {
        if (start.getTime() < nowMs) {
          continue;
        }
        candidate = start.getTime();
      }
      if (candidate < nextTime) {
        next = event;
        nextTime = candidate;
      }
    }
    return next;
  }, [visibleEvents, now]);

  const handleRefresh = useCallback(() => {
    void loadCalendar(false, true);
  }, [loadCalendar]);

  const handleRetry = useCallback(() => {
    void loadCalendar(true);
  }, [loadCalendar]);

  const handleOpenEvent = useCallback((event: CalendarEventItem) => {
    setModal({ kind: 'event', event });
  }, []);

  const handleSelectEvent = useCallback((event: CalendarEventItem) => {
    setModal({ kind: 'event', event });
  }, []);

  const handleCloseModal = useCallback(() => {
    setModal(null);
  }, []);

  const handleCalendarMutated = useCallback(() => {
    void loadCalendar(false, true);
  }, [loadCalendar]);

  const moveEventToDay = useCallback(
    async (targetEvent: CalendarEventItem, dateKey: string) => {
      if (isMovingEvent) {
        return;
      }
      setIsMovingEvent(true);
      setMoveError(null);
      try {
        await updateCalendarEvent(targetEvent.id, { date: dateKey });
        setMovingEvent(null);
        await loadCalendar(false, true);
      } catch (cause) {
        setMoveError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Unable to move the event.',
        );
      } finally {
        setIsMovingEvent(false);
      }
    },
    [isMovingEvent, loadCalendar],
  );

  const handleDropEventOnDay = useCallback(
    async (eventId: string, dateKey: string) => {
      if (!eventId) {
        return;
      }
      setMoveError(null);
      try {
        await updateCalendarEvent(eventId, { date: dateKey });
        await loadCalendar(false, true);
      } catch (cause) {
        setMoveError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Unable to move the event.',
        );
      }
    },
    [loadCalendar],
  );

  const handleActivateDay = useCallback(
    (dateKey: string) => {
      if (movingEvent) {
        void moveEventToDay(movingEvent, dateKey);
        return;
      }
      setModal({ kind: 'day', dateKey });
    },
    [movingEvent, moveEventToDay],
  );

  const handleStartPickMoveDay = useCallback((event: CalendarEventItem) => {
    setModal(null);
    setMovingEvent(event);
    setMoveError(null);
  }, []);

  const cancelMoving = useCallback(() => {
    setMovingEvent(null);
    setMoveError(null);
  }, []);

  const clearDragState = useCallback(() => {
    setDraggingEventId(null);
    setDragOverDateKey(null);
    document.body.removeAttribute('data-no-swipe');
  }, []);

  useEffect(() => {
    return () => {
      document.body.removeAttribute('data-no-swipe');
    };
  }, []);

  const handleEventDragStart = useCallback(
    (dragEvent: DragEvent<HTMLDivElement>, event: CalendarEventItem) => {
      dragEvent.dataTransfer.setData('text/plain', event.id);
      dragEvent.dataTransfer.effectAllowed = 'move';
      setDraggingEventId(event.id);
      setDragOverDateKey(null);
      document.body.setAttribute('data-no-swipe', 'true');
    },
    [],
  );

  const handleEventDragEnd = useCallback(() => {
    clearDragState();
  }, [clearDragState]);

  const handleDayDragOver = useCallback(
    (dragEvent: DragEvent<HTMLDivElement>, dateKey: string) => {
      const hasDraggedEvent =
        draggingEventId !== null ||
        Array.from(dragEvent.dataTransfer.types).includes('text/plain');
      if (!hasDraggedEvent) {
        return;
      }
      dragEvent.preventDefault();
      dragEvent.dataTransfer.dropEffect = 'move';
      setDragOverDateKey((previous) =>
        previous === dateKey ? previous : dateKey,
      );
    },
    [draggingEventId],
  );

  const handleDayDragLeave = useCallback(
    (dragEvent: DragEvent<HTMLDivElement>, dateKey: string) => {
      const nextTarget = dragEvent.relatedTarget;
      if (
        nextTarget instanceof Node &&
        dragEvent.currentTarget.contains(nextTarget)
      ) {
        return;
      }
      setDragOverDateKey((previous) =>
        previous === dateKey ? null : previous,
      );
    },
    [],
  );

  const handleDayDrop = useCallback(
    (dragEvent: DragEvent<HTMLDivElement>, dateKey: string) => {
      dragEvent.preventDefault();
      const eventId =
        dragEvent.dataTransfer.getData('text/plain') ||
        draggingEventId ||
        '';
      clearDragState();
      if (eventId) {
        void handleDropEventOnDay(eventId, dateKey);
      }
    },
    [clearDragState, draggingEventId, handleDropEventOnDay],
  );

  const toggleAccount = useCallback((accountId: string) => {
    setHiddenAccountIds((previous) => {
      const next = new Set(previous);
      if (next.has(accountId)) {
        next.delete(accountId);
      } else {
        next.add(accountId);
      }
      return next;
    });
  }, []);

  return (
    <div className="relative flex h-full min-h-0 w-full overflow-hidden bg-transparent text-white">
      <aside
        className="relative flex w-[35%] shrink-0 flex-col overflow-hidden text-white"
        aria-label="Scenic panel"
      >
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(6,8,9,0.48) 0%, rgba(6,8,9,0.05) 45%, rgba(6,8,9,0.68) 100%)',
          }}
        />

        <div className="relative z-10 flex min-h-0 flex-1 flex-col p-4">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              aria-label="Refresh calendar"
              title="Refresh calendar"
              aria-busy={isRefreshing}
              className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/35 bg-white/10 text-white backdrop-blur-sm transition-colors hover:bg-white/20 active:bg-white/25"
            >
              <RefreshCw
                size={18}
                strokeWidth={2}
                aria-hidden="true"
                className={isRefreshing ? 'animate-spin' : undefined}
              />
            </button>

            <div className="flex min-w-0 flex-col items-end">
              <div className="flex items-center gap-3">
                {dolphinsGame ? (
                  <DolphinsSidebarWidget game={dolphinsGame} now={now} />
                ) : null}

                <div className="flex shrink-0 items-start gap-1">
                  <time
                    className="text-[46px] font-light leading-none tracking-tight tabular-nums text-white"
                    dateTime={now.toISOString()}
                    aria-live="off"
                  >
                    {formatClock(now)}
                  </time>
                  <span className="mt-1 text-[10px] font-bold uppercase leading-none tracking-[0.12em] text-white/90">
                    {formatMeridiem(now)}
                  </span>
                </div>
              </div>
              <p className="mt-1.5 text-[10.5px] font-semibold uppercase leading-none tracking-[0.12em] text-white/90">
                {formatHeaderDate(now)}
              </p>
            </div>
          </div>

          <div className="mt-auto flex flex-col gap-2.5">
            <div className="flex items-center gap-3 px-0.5 text-white">
              <span className="flex items-center gap-1.5">
                <CloudSun size={20} strokeWidth={1.8} aria-hidden="true" />
                <span className="text-[17px] font-semibold leading-none tabular-nums">
                  60°
                </span>
              </span>
              <span aria-hidden="true" className="h-3 w-px bg-white/30" />
              <span className="flex items-center gap-1 text-[11px] font-semibold leading-none text-white/90">
                <Wind size={13} strokeWidth={2} aria-hidden="true" />
                8 mph
              </span>
              <span className="flex items-center gap-1 text-[11px] font-semibold leading-none text-white/90">
                <Sunrise size={13} strokeWidth={2} aria-hidden="true" />
                7:12 AM
              </span>
            </div>

            {nextEvent ? (
              <button
                type="button"
                onClick={() => handleOpenEvent(nextEvent)}
                title={nextEvent.title}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-[18px] border border-white/20 bg-[#060809]/55 px-3.5 py-2.5 text-left text-white shadow-lg backdrop-blur-md transition-colors hover:bg-[#060809]/70"
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: nextEvent.color }}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-bold uppercase leading-none tracking-[0.14em] text-white/65">
                      UP NEXT
                    </span>
                    <span className="shrink-0 text-[10px] font-semibold leading-none tabular-nums text-white/65">
                      {formatUpNextWhen(nextEvent, now)}
                    </span>
                  </span>
                  <span className="mt-1 block truncate text-[13px] font-semibold leading-snug text-white">
                    {nextEvent.title}
                  </span>
                </span>
              </button>
            ) : (
              <div className="flex w-full items-center gap-2.5 rounded-[18px] border border-white/20 bg-[#060809]/55 px-3.5 py-2.5 text-white shadow-lg backdrop-blur-md">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#04b488]"
                />
                <span className="text-[13px] font-semibold">
                  Clear schedule ahead
                </span>
              </div>
            )}
          </div>
        </div>
      </aside>

      <section
        className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col border-l border-white/15 bg-[#060809]/60 p-4 backdrop-blur-xl"
        aria-label="Four week calendar"
        aria-busy={isLoading && !data}
      >
        {movingEvent ? (
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-[14px] border border-[#04b488]/55 bg-[#04b488]/15 px-3 py-2 text-white shadow-lg backdrop-blur-md">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Move
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-[#04b488]"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold leading-tight text-white">
                  Tap any date to move: {movingEvent.title}
                </p>
                {moveError ? (
                  <p
                    role="alert"
                    className="mt-0.5 break-words text-[11px] font-medium leading-tight text-red-200"
                  >
                    {moveError}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[11px] font-medium leading-tight text-white/65">
                    Tap a day tile below
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={cancelMoving}
              className="flex h-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/20 active:bg-white/25"
            >
              Cancel
            </button>
          </div>
        ) : null}

        {!movingEvent && moveError ? (
          <div
            role="alert"
            className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-[12px] border border-red-400/40 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-100"
          >
            <span className="min-w-0 flex-1 break-words">{moveError}</span>
            <button
              type="button"
              onClick={() => setMoveError(null)}
              className="flex h-11 min-h-11 shrink-0 items-center justify-center rounded-[10px] border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/20 active:bg-white/25"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <div className="flex shrink-0 items-center justify-between gap-2 pb-1">
          <h2 className="shrink-0 text-[24px] font-light leading-none tracking-tight text-white">
            {rangeTitle}
          </h2>

          {accounts.length > 0 ? (
            <div className="kiosk-scroll-x flex min-w-0 flex-1 items-center justify-end gap-1.5 overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {accounts.map((account) => {
                const hidden = hiddenAccountIds.has(account.id);
                return (
                  <button
                    key={account.id}
                    type="button"
                    onClick={() => toggleAccount(account.id)}
                    aria-pressed={!hidden}
                    title={`${hidden ? 'Show' : 'Hide'} ${account.label}`}
                    className={`flex h-9 min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/10 px-2.5 text-[11px] font-semibold leading-none text-white transition-colors hover:bg-white/20 ${
                      hidden ? 'opacity-40' : ''
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: account.color,
                      }}
                    />
                    <span className="max-w-[92px] truncate">
                      {account.label}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="grid shrink-0 grid-cols-7 pb-2 pt-2">
          {WEEKDAY_LABELS.map((label, index) => (
            <span
              key={`${label}-${index}`}
              className="text-center text-[11px] font-semibold uppercase leading-none tracking-[0.18em] text-white/60"
            >
              {label}
            </span>
          ))}
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            {weeks.map((week) => (
              <div key={week.key} className="relative min-h-0 flex-1">
                <div className="grid h-full min-h-0 grid-cols-7 gap-2">
                  {week.days.map((day, colIndex) => {
                    const dayEvents = eventsByDay.get(day.dateKey) ?? [];
                    const singleDayEvents = dayEvents.filter(
                      (event) => !eventSpan(event)?.isMultiDay,
                    );
                    const reservedLanes =
                      week.reservedLanesByCol[colIndex] ?? 0;
                    const reservedPx = reservedLanes * MULTI_DAY_LANE_PX;
                    const hiddenMultiDayCount =
                      week.hiddenMultiDayByCol[colIndex] ?? 0;
                    const maxVisibleSingle = Math.max(
                      0,
                      MAX_VISIBLE_EVENTS - reservedLanes,
                    );
                    const visibleDayEvents = singleDayEvents.slice(
                      0,
                      maxVisibleSingle,
                    );
                    const hiddenCount =
                      singleDayEvents.length -
                      visibleDayEvents.length +
                      hiddenMultiDayCount;
                const monthLabel =
                  MONTH_SHORT[day.date.getMonth()] ?? String(day.dayNumber);
                const fullDate = formatDayLongDate(day.date);
                const eventCountLabel =
                  dayEvents.length === 1
                    ? '1 event'
                    : `${dayEvents.length} events`;
                const isPast = day.dateKey < todayKey && !day.isToday;
                const isDragOver = dragOverDateKey === day.dateKey;

                return (
                  <div
                    key={day.dateKey}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleActivateDay(day.dateKey)}
                    onKeyDown={(keyboardEvent) => {
                      if (
                        keyboardEvent.key === 'Enter' ||
                        keyboardEvent.key === ' '
                      ) {
                        keyboardEvent.preventDefault();
                        handleActivateDay(day.dateKey);
                      }
                    }}
                    onDragOver={(dragEvent) =>
                      handleDayDragOver(dragEvent, day.dateKey)
                    }
                    onDragLeave={(dragEvent) =>
                      handleDayDragLeave(dragEvent, day.dateKey)
                    }
                    onDrop={(dragEvent) =>
                      handleDayDrop(dragEvent, day.dateKey)
                    }
                    aria-label={`${fullDate}, ${eventCountLabel}`}
                    className={`relative flex min-h-0 min-w-0 cursor-pointer flex-col items-center rounded-[14px] border px-1.5 pb-1.5 pt-1.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#04b488]/40 ${
                      isDragOver
                        ? 'border-[#04b488] bg-[#04b488]/25'
                        : day.isToday
                          ? 'border-[#04b488]/75 bg-[#04b488]/20 shadow-[0_0_24px_rgba(4,180,136,0.22)] hover:border-[#04b488] hover:bg-[#04b488]/25'
                          : 'border-white/[0.11] bg-white/[0.07] hover:border-white/25 hover:bg-white/[0.14]'
                    } ${isPast ? 'opacity-40' : ''} ${
                      movingEvent ? 'cursor-copy' : ''
                    }`}
                  >
                    <div className="flex min-h-0 w-full flex-1 flex-col items-center">
                      <div className="flex h-9 shrink-0 items-center justify-center">
                        {day.isToday ? (
                          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#04b488] text-[19px] font-semibold leading-none text-white tabular-nums">
                            {day.dayNumber}
                          </span>
                        ) : day.isMonthStart ? (
                          <span className="whitespace-nowrap text-[16px] font-normal leading-none tracking-tight text-white tabular-nums">
                            {monthLabel} {day.dayNumber}
                          </span>
                        ) : (
                          <span className="text-[19px] font-light leading-none tracking-tight text-white/95 tabular-nums">
                            {day.dayNumber}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex min-h-0 w-full flex-1 flex-col gap-[3px] overflow-hidden">
                        <div
                          aria-hidden="true"
                          className="shrink-0"
                          style={{ height: `${reservedPx}px` }}
                        />
                        {visibleDayEvents.map((event) => {
                        const isDragging = draggingEventId === event.id;
                        const handlePillClick = (
                          clickEvent: MouseEvent<HTMLDivElement>,
                        ) => {
                          clickEvent.stopPropagation();
                          if (movingEvent) {
                            void moveEventToDay(movingEvent, day.dateKey);
                            return;
                          }
                          handleOpenEvent(event);
                        };

                        const start = parseEventDate(event.start);
                        const timeLabel = start
                          ? formatCompactTime(start)
                          : '';

                        if (event.allDay) {
                          return (
                            <div
                              key={event.id}
                              draggable
                              onDragStart={(dragEvent) =>
                                handleEventDragStart(dragEvent, event)
                              }
                              onDragEnd={handleEventDragEnd}
                              onClick={handlePillClick}
                              title={event.title}
                              className={`flex w-full min-w-0 shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full px-2 py-0.5 text-center text-[10px] font-semibold leading-tight text-white transition-opacity hover:opacity-85 ${
                                movingEvent
                                  ? 'cursor-copy'
                                  : 'cursor-grab active:cursor-grabbing'
                              } ${isDragging ? 'opacity-50' : ''}`}
                              style={{ backgroundColor: event.color }}
                            >
                              {event.kind === 'mealie' ? (
                                <Utensils
                                  size={10}
                                  strokeWidth={2.2}
                                  aria-hidden="true"
                                  className="shrink-0"
                                />
                              ) : null}
                              <span className="min-w-0 truncate">
                                {event.title}
                              </span>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={event.id}
                            draggable
                            onDragStart={(dragEvent) =>
                              handleEventDragStart(dragEvent, event)
                            }
                            onDragEnd={handleEventDragEnd}
                            onClick={handlePillClick}
                            title={`${timeLabel} ${event.title}`.trim()}
                            className={`flex w-full min-w-0 shrink-0 flex-col overflow-hidden rounded-[6px] border-l-2 bg-white/[0.09] px-1.5 py-[2px] transition-colors hover:bg-white/[0.15] ${
                              movingEvent
                                ? 'cursor-copy'
                                : 'cursor-grab active:cursor-grabbing'
                            } ${isDragging ? 'opacity-50' : ''}`}
                            style={{ borderColor: event.color }}
                          >
                            {timeLabel ? (
                              <span className="truncate text-[10px] leading-tight tabular-nums text-white/70">
                                {timeLabel}
                              </span>
                            ) : null}
                            <span className="flex min-w-0 items-center gap-1">
                              {event.kind === 'mealie' ? (
                                <Utensils
                                  size={10}
                                  strokeWidth={2.2}
                                  aria-hidden="true"
                                  className="shrink-0 text-white/80"
                                />
                              ) : null}
                              <span className="min-w-0 truncate text-[10.5px] font-medium leading-tight text-white">
                                {event.title}
                              </span>
                            </span>
                          </div>
                        );
                      })}

                      {hiddenCount > 0 ? (
                        <span className="mt-0.5 w-full shrink-0 text-center text-[10px] font-semibold leading-tight text-white/70">
                          +{hiddenCount} more
                        </span>
                      ) : null}
                    </div>
                    </div>
                  </div>
                );
                  })}
                </div>

                <div
                  className="pointer-events-none absolute inset-x-0 top-[46px] z-10 grid grid-cols-7 gap-x-2 gap-y-[3px]"
                  style={{
                    gridTemplateRows: `repeat(${MAX_MULTI_DAY_LANES}, 20px)`,
                  }}
                >
                  {week.visibleSegments.map((segment) => {
                    const isDragging = draggingEventId === segment.event.id;
                    const start = parseEventDate(segment.event.start);
                    const timeLabel =
                      !segment.event.allDay &&
                      !segment.continuesFromPrevWeek &&
                      start
                        ? formatCompactTime(start)
                        : '';
                    const targetDateKey =
                      week.days[segment.startCol]?.dateKey ??
                      week.days[0]?.dateKey ??
                      '';
                    const handleBarClick = (
                      clickEvent: MouseEvent<HTMLDivElement>,
                    ) => {
                      clickEvent.stopPropagation();
                      if (movingEvent) {
                        if (targetDateKey) {
                          void moveEventToDay(movingEvent, targetDateKey);
                        }
                        return;
                      }
                      handleOpenEvent(segment.event);
                    };

                    return (
                      <div
                        key={`${week.key}-${segment.event.id}`}
                        draggable
                        onDragStart={(dragEvent) =>
                          handleEventDragStart(dragEvent, segment.event)
                        }
                        onDragEnd={handleEventDragEnd}
                        onClick={handleBarClick}
                        title={segment.event.title}
                        style={{
                          gridColumn: `${segment.startCol + 1} / ${
                            segment.endCol + 2
                          }`,
                          gridRow: segment.lane + 1,
                          backgroundColor: segment.event.color,
                        }}
                        className={`pointer-events-auto flex h-[20px] min-w-0 items-center gap-1.5 overflow-hidden px-2.5 text-left text-[10.5px] font-semibold leading-none text-white shadow-sm transition-opacity hover:opacity-90 ${
                          segment.continuesFromPrevWeek
                            ? 'rounded-l-[2px]'
                            : 'rounded-l-full'
                        } ${
                          segment.continuesToNextWeek
                            ? 'rounded-r-[2px]'
                            : 'rounded-r-full'
                        } ${
                          movingEvent
                            ? 'cursor-copy'
                            : 'cursor-grab active:cursor-grabbing'
                        } ${isDragging ? 'opacity-50' : ''}`}
                      >
                        {segment.event.kind === 'mealie' ? (
                          <Utensils
                            size={10}
                            strokeWidth={2.2}
                            aria-hidden="true"
                            className="shrink-0"
                          />
                        ) : null}
                        <span className="min-w-0 truncate">
                          {segment.event.title}
                        </span>
                        {timeLabel ? (
                          <span className="shrink-0 text-[10px] font-medium tabular-nums text-white/80">
                            {timeLabel}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

            {error && !data ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-[20px] bg-[#060809]/80 px-6 text-center text-white backdrop-blur-md">
                <p className="text-sm font-semibold text-white">
                  Calendar unavailable
                </p>
                <p className="max-w-xs break-words text-xs leading-relaxed text-white/70">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="mt-1 flex h-11 min-h-11 items-center justify-center gap-2 rounded-[12px] border border-white/30 bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20 active:bg-white/25"
                >
                  <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
                  Try again
                </button>
              </div>
            ) : null}
        </div>
      </section>

      <EventModal
        event={modalEvent}
        dateKey={modal?.kind === 'day' ? modal.dateKey : null}
        dayEvents={modalDayEvents}
        accounts={accounts}
        onClose={handleCloseModal}
        onSelectEvent={handleSelectEvent}
        onMutated={handleCalendarMutated}
        onStartPickMoveDay={handleStartPickMoveDay}
      />
    </div>
  );
}
