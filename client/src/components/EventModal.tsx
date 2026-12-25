import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  Move,
  Pencil,
  Plus,
  Search,
  Trash2,
  Utensils,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  CalendarAccountSummary,
  CalendarEventItem,
  MealieRecipeDetail,
  MealieRecipeSummary,
} from '../../../shared/types';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  deleteMealieMeal,
  fetchMealieDashboard,
  fetchMealieRecipe,
  scheduleMealieMeal,
  updateCalendarEvent,
} from '../api/client';
import RecipeModal from './RecipeModal';

interface EventModalProps {
  event: CalendarEventItem | null;
  dateKey: string | null;
  dayEvents: CalendarEventItem[];
  onClose: () => void;
  onSelectEvent?: (event: CalendarEventItem) => void;
  accounts?: CalendarAccountSummary[];
  onMutated?: () => void;
  onStartPickMoveDay?: (event: CalendarEventItem) => void;
}

type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const MEAL_TYPES: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
];

const INPUT_CLASS =
  'h-11 min-h-11 w-full rounded-[12px] border border-white/15 bg-white/[0.08] px-3 text-sm text-white placeholder:text-white/40 transition-colors focus:border-[#04b488] focus:outline-none focus:ring-2 focus:ring-[#04b488]/25';

const TEXTAREA_CLASS =
  'min-h-[88px] w-full resize-none rounded-[12px] border border-white/15 bg-white/[0.08] px-3 py-2.5 text-sm leading-relaxed text-white placeholder:text-white/40 transition-colors focus:border-[#04b488] focus:outline-none focus:ring-2 focus:ring-[#04b488]/25';

const PILL_BASE_CLASS =
  'flex h-11 min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold text-white transition-colors duration-fast';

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

function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(key.trim());
  if (!match) {
    return parseEventDate(key);
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKeyOfDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function eventDateKey(event: CalendarEventItem): string {
  const start = parseEventDate(event.start);
  return start ? dateKeyOfDate(start) : '';
}

function addDaysToKey(key: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) {
    return key;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day + days);
  return Number.isNaN(date.getTime()) ? key : dateKeyOfDate(date);
}

function eventInclusiveEndKey(event: CalendarEventItem): string {
  const start = parseEventDate(event.start);
  if (!start) {
    return '';
  }
  const startKey = dateKeyOfDate(start);
  const end = parseEventDate(event.end);
  if (!end || end.getTime() <= start.getTime()) {
    return startKey;
  }
  const isMidnight =
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getSeconds() === 0 &&
    end.getMilliseconds() === 0;
  let inclusiveEnd = end;
  if (isMidnight) {
    inclusiveEnd = new Date(end);
    inclusiveEnd.setDate(inclusiveEnd.getDate() - 1);
  }
  const endKey = dateKeyOfDate(inclusiveEnd);
  return endKey < startKey ? startKey : endKey;
}

function daysBetweenDateKeys(startKey: string, endKey: string): number {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end) {
    return 1;
  }
  const startUtc = Date.UTC(
    start.getFullYear(),
    start.getMonth(),
    start.getDate(),
  );
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(1, Math.round((endUtc - startUtc) / 86_400_000) + 1);
}

function formatShortDay(key: string): string {
  const date = parseDateKey(key);
  if (!date) {
    return key;
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatMultiDaySummary(event: CalendarEventItem): string | null {
  const start = parseEventDate(event.start);
  if (!start) {
    return null;
  }
  const startKey = dateKeyOfDate(start);
  const endKey = eventInclusiveEndKey(event);
  const days = daysBetweenDateKeys(startKey, endKey);
  if (days <= 1) {
    return null;
  }
  return `${formatShortDay(startKey)} – ${formatShortDay(endKey)} (${days} days)`;
}

function formatTimeInput(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatLongDate(date: Date): string {
  const showYear = date.getFullYear() !== new Date().getFullYear();
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(showYear ? { year: 'numeric' } : {}),
  });
}

function formatEventWhen(event: CalendarEventItem): string {
  const start = parseEventDate(event.start);
  if (!start) {
    return event.allDay ? 'All day' : 'Time not specified';
  }
  const end = parseEventDate(event.end);

  if (event.allDay) {
    if (!end || end.getTime() <= start.getTime()) {
      return `${formatLongDate(start)} · All day`;
    }
    let inclusiveEnd = end;
    const isMidnight =
      end.getHours() === 0 &&
      end.getMinutes() === 0 &&
      end.getSeconds() === 0 &&
      end.getMilliseconds() === 0;
    if (isMidnight) {
      const previousDay = new Date(end);
      previousDay.setDate(previousDay.getDate() - 1);
      if (previousDay.getTime() >= start.getTime()) {
        inclusiveEnd = previousDay;
      }
    }
    if (isSameLocalDay(start, inclusiveEnd)) {
      return `${formatLongDate(start)} · All day`;
    }
    return `${formatLongDate(start)} – ${formatLongDate(inclusiveEnd)} · All day`;
  }

  if (!end || end.getTime() <= start.getTime()) {
    return `${formatLongDate(start)} · ${formatTime(start)}`;
  }
  if (isSameLocalDay(start, end)) {
    return `${formatLongDate(start)} · ${formatTime(start)} – ${formatTime(end)}`;
  }
  return `${formatLongDate(start)}, ${formatTime(start)} – ${formatLongDate(end)}, ${formatTime(end)}`;
}

function formatDayEventTime(event: CalendarEventItem): string {
  if (event.allDay) {
    return 'All day';
  }
  const start = parseEventDate(event.start);
  if (!start) {
    return 'Time not specified';
  }
  const end = parseEventDate(event.end);
  if (!end || end.getTime() <= start.getTime() || !isSameLocalDay(start, end)) {
    return formatTime(start);
  }
  return `${formatTime(start)} – ${formatTime(end)}`;
}

function eventSortTime(event: CalendarEventItem): number {
  const start = parseEventDate(event.start);
  return start ? start.getTime() : Number.MAX_SAFE_INTEGER;
}

function tintColor(color: string, alpha: number): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) {
    return `rgb(68 71 91 / ${alpha})`;
  }
  let hex = match[1] ?? '';
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((character) => character + character)
      .join('');
  }
  const numeric = parseInt(hex, 16);
  const red = (numeric >> 16) & 255;
  const green = (numeric >> 8) & 255;
  const blue = numeric & 255;
  return `rgb(${red} ${green} ${blue} / ${alpha})`;
}

function formatRecipeTimes(recipe: MealieRecipeSummary): string {
  const parts: string[] = [];
  if (recipe.prepTime) {
    parts.push(`Prep ${recipe.prepTime}`);
  }
  const total = recipe.totalTime || recipe.performTime;
  if (total) {
    parts.push(`Total ${total}`);
  }
  return parts.join(' · ');
}

function errorMessageOf(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message.trim()) {
    return cause.message;
  }
  return fallback;
}

function CloseIconButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      className="touch-target flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
    >
      <X size={20} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

function CloseFooterButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      className="touch-target mt-4 flex h-12 min-h-12 w-full shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
    >
      Close
    </button>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="mt-2 shrink-0 rounded-[12px] border border-red-400/40 bg-red-500/15 px-3 py-2 text-xs font-medium leading-snug text-red-100"
    >
      {message}
    </div>
  );
}

function RecipeThumbnail({
  imageUrl,
  name,
}: {
  imageUrl: string | null;
  name: string;
}) {
  const [failed, setFailed] = useState(false);

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-11 w-11 shrink-0 rounded-[10px] object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-white/12 bg-white/[0.06] text-white/60"
    >
      <UtensilsCrossed size={18} strokeWidth={1.7} />
    </span>
  );
}

function AllDayToggle({
  checked,
  onChange,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex h-11 min-h-11 w-full items-center justify-between rounded-[12px] border border-white/15 bg-white/[0.08] px-3 text-sm font-medium text-white transition-colors duration-fast hover:bg-white/[0.12] active:bg-white/[0.16]"
    >
      <span>All-day</span>
      <span
        aria-hidden="true"
        className={`relative flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-[#04b488] bg-[#04b488]'
            : 'border-white/25 bg-white/10'
        }`}
      >
        <span
          className={`absolute h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}

export default function EventModal({
  event,
  dateKey,
  dayEvents,
  onClose,
  onSelectEvent,
  accounts,
  onMutated,
  onStartPickMoveDay,
}: EventModalProps) {
  const isOpen = event !== null || dateKey !== null;

  const [addOpen, setAddOpen] = useState(false);
  const [addTitle, setAddTitle] = useState('');
  const [addDate, setAddDate] = useState('');
  const [addEndDate, setAddEndDate] = useState('');
  const [addAllDay, setAddAllDay] = useState(false);
  const [addStartTime, setAddStartTime] = useState('09:00');
  const [addEndTime, setAddEndTime] = useState('10:00');
  const [addAccountId, setAddAccountId] = useState('');
  const [addLocation, setAddLocation] = useState('');
  const [addDescription, setAddDescription] = useState('');
  const [isSavingAdd, setIsSavingAdd] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [mealType, setMealType] = useState<MealType>('dinner');
  const [recipeSearch, setRecipeSearch] = useState('');
  const [pickerRecipes, setPickerRecipes] = useState<MealieRecipeSummary[] | null>(
    null,
  );
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [schedulingRecipeId, setSchedulingRecipeId] = useState<string | null>(
    null,
  );

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editAllDay, setEditAllDay] = useState(false);
  const [editStartTime, setEditStartTime] = useState('09:00');
  const [editEndTime, setEditEndTime] = useState('10:00');
  const [editLocation, setEditLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [moveTargetDate, setMoveTargetDate] = useState('');
  const [isMoving, setIsMoving] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);

  const [recipeDetail, setRecipeDetail] = useState<MealieRecipeDetail | null>(
    null,
  );
  const [recipeLoading, setRecipeLoading] = useState(false);
  const [recipeError, setRecipeError] = useState<string | null>(null);

  const eventId = event?.id ?? null;
  const eventStart = event?.start ?? null;

  useEffect(() => {
    const key = event ? eventDateKey(event) : '';
    const endKey = event ? eventInclusiveEndKey(event) : '';
    setAddOpen(false);
    setAddEndDate('');
    setPickerOpen(false);
    setPickerError(null);
    setPickerRecipes(null);
    setRecipeSearch('');
    setSchedulingRecipeId(null);
    setEditing(false);
    setConfirmDelete(false);
    setActionError(null);
    setRecipeDetail(null);
    setRecipeError(null);
    setRecipeLoading(false);
    setIsSavingAdd(false);
    setIsSavingEdit(false);
    setIsDeleting(false);
    setIsMoving(false);
    setMoveTargetDate(key);
    setEditTitle(event?.title ?? '');
    setEditDate(key);
    setEditEndDate(endKey || key);
    setEditAllDay(event?.allDay ?? false);
    if (event && !event.allDay) {
      const start = parseEventDate(event.start);
      const end = parseEventDate(event.end);
      setEditStartTime(start ? formatTimeInput(start) : '09:00');
      setEditEndTime(
        end && start && end.getTime() > start.getTime()
          ? formatTimeInput(end)
          : '10:00',
      );
    } else {
      setEditStartTime('09:00');
      setEditEndTime('10:00');
    }
    setEditLocation(event?.location ?? '');
    setEditDescription(event?.description ?? '');
  }, [eventId, eventStart, dateKey]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key !== 'Escape') {
        return;
      }
      if (recipeDetail) {
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, recipeDetail]);

  const sortedDayEvents = useMemo(() => {
    return dayEvents
      .slice()
      .sort((a, b) => {
        if (a.allDay !== b.allDay) {
          return a.allDay ? -1 : 1;
        }
        return eventSortTime(a) - eventSortTime(b);
      });
  }, [dayEvents]);

  const calendarAccounts = useMemo(
    () => (accounts ?? []).filter((account) => account.id !== 'mealie-meals'),
    [accounts],
  );

  const filteredRecipes = useMemo(() => {
    const list = pickerRecipes ?? [];
    const query = recipeSearch.trim().toLowerCase();
    if (!query) {
      return list;
    }
    return list.filter((recipe) => {
      if (recipe.name.toLowerCase().includes(query)) {
        return true;
      }
      if (recipe.description.toLowerCase().includes(query)) {
        return true;
      }
      if (recipe.tags.some((tag) => tag.toLowerCase().includes(query))) {
        return true;
      }
      return recipe.categories.some((category) =>
        category.toLowerCase().includes(query),
      );
    });
  }, [pickerRecipes, recipeSearch]);

  const loadPickerRecipes = useCallback(async () => {
    setPickerLoading(true);
    setPickerError(null);
    try {
      const dashboard = await fetchMealieDashboard();
      setPickerRecipes(dashboard.recipes ?? []);
    } catch (cause) {
      setPickerRecipes(null);
      setPickerError(errorMessageOf(cause, 'Unable to load recipes.'));
    } finally {
      setPickerLoading(false);
    }
  }, []);

  if (!isOpen) {
    return null;
  }

  const dayDate = dateKey ? parseDateKey(dateKey) : null;
  const activeDateKey = dateKey ?? '';
  const currentEventDateKey = event ? eventDateKey(event) : '';
  const isMealieEvent = event?.kind === 'mealie';
  const mealieRecipeKey =
    event?.mealieRecipeSlug || event?.mealieRecipeId || '';
  const multiDaySummary = event ? formatMultiDaySummary(event) : null;

  const backToDay = () => {
    setAddOpen(false);
    setPickerOpen(false);
    setActionError(null);
    setPickerError(null);
  };

  const openAddForm = () => {
    const next = !addOpen;
    setPickerOpen(false);
    setActionError(null);
    setAddOpen(next);
    if (next) {
      setAddTitle('');
      setAddDate(activeDateKey);
      setAddEndDate(activeDateKey);
      setAddAllDay(false);
      setAddStartTime('09:00');
      setAddEndTime('10:00');
      setAddAccountId(calendarAccounts[0]?.id ?? '');
      setAddLocation('');
      setAddDescription('');
    }
  };

  const openRecipePicker = () => {
    const next = !pickerOpen;
    setAddOpen(false);
    setActionError(null);
    setPickerOpen(next);
    if (next) {
      setMealType('dinner');
      setRecipeSearch('');
      setPickerError(null);
      setSchedulingRecipeId(null);
      if (pickerRecipes === null && !pickerLoading) {
        void loadPickerRecipes();
      }
    }
  };

  const handleCreateEvent = async (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    if (isSavingAdd) {
      return;
    }
    const title = addTitle.trim();
    if (!title) {
      setActionError('Give the event a title.');
      return;
    }
    if (!addDate) {
      setActionError('Choose a date for the event.');
      return;
    }
    const endDate = addEndDate && addEndDate >= addDate ? addEndDate : addDate;
    if (
      !addAllDay &&
      endDate === addDate &&
      addStartTime &&
      addEndTime &&
      addEndTime <= addStartTime
    ) {
      setActionError('End time must be after the start time.');
      return;
    }
    setIsSavingAdd(true);
    setActionError(null);
    try {
      await createCalendarEvent({
        title,
        date: addDate,
        endDate,
        allDay: addAllDay,
        ...(addAllDay
          ? {}
          : { startTime: addStartTime, endTime: addEndTime }),
        ...(addAccountId ? { accountId: addAccountId } : {}),
        ...(addLocation.trim() ? { location: addLocation.trim() } : {}),
        ...(addDescription.trim()
          ? { description: addDescription.trim() }
          : {}),
      });
      setAddOpen(false);
      setAddTitle('');
      onMutated?.();
    } catch (cause) {
      setActionError(errorMessageOf(cause, 'Unable to create the event.'));
    } finally {
      setIsSavingAdd(false);
    }
  };

  const handleScheduleRecipe = async (recipe: MealieRecipeSummary) => {
    if (!dateKey || schedulingRecipeId) {
      return;
    }
    setSchedulingRecipeId(recipe.id);
    setPickerError(null);
    try {
      await scheduleMealieMeal({
        date: dateKey,
        entryType: mealType,
        recipeId: recipe.id,
        recipeSlug: recipe.slug,
        recipeName: recipe.name,
        imageUrl: recipe.imageUrl,
      });
      setPickerOpen(false);
      setRecipeSearch('');
      onMutated?.();
    } catch (cause) {
      setPickerError(errorMessageOf(cause, 'Unable to schedule the recipe.'));
    } finally {
      setSchedulingRecipeId(null);
    }
  };

  const startEditing = () => {
    if (!event) {
      return;
    }
    const key = eventDateKey(event) || activeDateKey;
    const start = parseEventDate(event.start);
    const end = parseEventDate(event.end);
    const startTime = start ? formatTimeInput(start) : '09:00';
    const endTime =
      !event.allDay &&
      start &&
      end &&
      end.getTime() > start.getTime() &&
      isSameLocalDay(start, end)
        ? formatTimeInput(end)
        : '10:00';
    setEditTitle(event.title);
    setEditDate(key);
    setEditEndDate(eventInclusiveEndKey(event) || key);
    setEditAllDay(Boolean(event.allDay));
    setEditStartTime(event.allDay ? '09:00' : startTime);
    setEditEndTime(event.allDay ? '10:00' : endTime);
    setEditLocation(event.location ?? '');
    setEditDescription(event.description ?? '');
    setEditing(true);
    setConfirmDelete(false);
    setActionError(null);
  };

  const handleSaveEdit = async (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    if (!event || isSavingEdit) {
      return;
    }
    const title = editTitle.trim();
    if (!title) {
      setActionError('Give the event a title.');
      return;
    }
    if (!editDate) {
      setActionError('Choose a date for the event.');
      return;
    }
    const endDate =
      editEndDate && editEndDate >= editDate ? editEndDate : editDate;
    if (
      !editAllDay &&
      endDate === editDate &&
      editStartTime &&
      editEndTime &&
      editEndTime <= editStartTime
    ) {
      setActionError('End time must be after the start time.');
      return;
    }
    setIsSavingEdit(true);
    setActionError(null);
    try {
      await updateCalendarEvent(event.id, {
        title,
        date: editDate,
        endDate,
        allDay: editAllDay,
        ...(editAllDay
          ? {}
          : { startTime: editStartTime, endTime: editEndTime }),
        location: editLocation.trim(),
        description: editDescription.trim(),
      });
      setEditing(false);
      setMoveTargetDate(editDate);
      onMutated?.();
    } catch (cause) {
      setActionError(errorMessageOf(cause, 'Unable to update the event.'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleMoveToDate = async (targetDate: string) => {
    if (!event || isMoving) {
      return;
    }
    if (!targetDate) {
      setActionError('Choose a date to move the event to.');
      return;
    }
    setIsMoving(true);
    setActionError(null);
    try {
      await updateCalendarEvent(event.id, { date: targetDate });
      setMoveTargetDate(targetDate);
      onMutated?.();
    } catch (cause) {
      setActionError(errorMessageOf(cause, 'Unable to move the event.'));
    } finally {
      setIsMoving(false);
    }
  };

  const handleDeleteEvent = async () => {
    if (!event || isDeleting) {
      return;
    }
    setIsDeleting(true);
    setActionError(null);
    try {
      if (event.kind === 'mealie' && event.mealiePlanId) {
        await deleteMealieMeal(event.mealiePlanId);
      } else {
        await deleteCalendarEvent(event.id);
      }
      onMutated?.();
      onClose();
    } catch (cause) {
      setActionError(errorMessageOf(cause, 'Unable to delete the event.'));
      setIsDeleting(false);
    }
  };

  const handleViewRecipe = async () => {
    if (!mealieRecipeKey || recipeLoading) {
      return;
    }
    setRecipeLoading(true);
    setRecipeError(null);
    try {
      const detail = await fetchMealieRecipe(mealieRecipeKey);
      setRecipeDetail(detail);
    } catch (cause) {
      setRecipeError(errorMessageOf(cause, 'Unable to load the recipe.'));
    } finally {
      setRecipeLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#060809]/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
      onClick={(clickEvent) => {
        if (clickEvent.target === clickEvent.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        style={{ colorScheme: 'dark' }}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-[460px] flex-col overflow-hidden rounded-[22px] border border-white/15 bg-[#060809]/90 p-5 text-white shadow-2xl backdrop-blur-xl sm:p-6"
        onClick={(clickEvent) => clickEvent.stopPropagation()}
      >
        {event ? (
          <>
            <div className="flex shrink-0 items-start justify-between gap-3">
              <span
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold leading-none text-white"
                style={{
                  backgroundColor: tintColor(event.color, 0.16),
                  border: `1px solid ${tintColor(event.color, 0.4)}`,
                }}
              >
                {isMealieEvent ? (
                  <Utensils
                    size={12}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: event.color }}
                  />
                )}
                <span className="truncate">{event.accountLabel}</span>
              </span>
              <CloseIconButton onClose={onClose} />
            </div>

            {editing ? (
              <form
                onSubmit={handleSaveEdit}
                className="mt-3 flex min-h-0 flex-1 flex-col"
              >
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setActionError(null);
                    }}
                    aria-label="Cancel editing"
                    className="touch-target flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
                  >
                    <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
                  </button>
                  <h2
                    id="event-modal-title"
                    className="min-w-0 flex-1 break-words text-xl font-semibold leading-snug text-white"
                  >
                    Edit Event
                  </h2>
                </div>

                <div className="kiosk-scroll mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Title
                    </span>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(changeEvent) =>
                        setEditTitle(changeEvent.target.value)
                      }
                      placeholder="Event title"
                      className={INPUT_CLASS}
                      required
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block min-w-0">
                      <span className="mb-1 block text-xs font-semibold text-white/65">
                        Start date
                      </span>
                      <input
                        type="date"
                        value={editDate}
                        onChange={(changeEvent) => {
                          const nextDate = changeEvent.target.value;
                          setEditDate(nextDate);
                          if (
                            nextDate &&
                            (!editEndDate || editEndDate < nextDate)
                          ) {
                            setEditEndDate(nextDate);
                          }
                        }}
                        className={`${INPUT_CLASS} min-w-0`}
                        required
                      />
                    </label>
                    <label className="block min-w-0">
                      <span className="mb-1 block text-xs font-semibold text-white/65">
                        End date
                      </span>
                      <input
                        type="date"
                        value={editEndDate}
                        min={editDate || undefined}
                        onChange={(changeEvent) =>
                          setEditEndDate(changeEvent.target.value)
                        }
                        className={`${INPUT_CLASS} min-w-0`}
                        required
                      />
                    </label>
                  </div>

                  <AllDayToggle
                    checked={editAllDay}
                    onChange={setEditAllDay}
                  />

                  {!editAllDay ? (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-white/65">
                          Start time
                        </span>
                        <input
                          type="time"
                          value={editStartTime}
                          onChange={(changeEvent) =>
                            setEditStartTime(changeEvent.target.value)
                          }
                          className={INPUT_CLASS}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-white/65">
                          End time
                        </span>
                        <input
                          type="time"
                          value={editEndTime}
                          onChange={(changeEvent) =>
                            setEditEndTime(changeEvent.target.value)
                          }
                          className={INPUT_CLASS}
                        />
                      </label>
                    </div>
                  ) : null}

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Location
                    </span>
                    <input
                      type="text"
                      value={editLocation}
                      onChange={(changeEvent) =>
                        setEditLocation(changeEvent.target.value)
                      }
                      placeholder="Optional location"
                      className={INPUT_CLASS}
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Notes
                    </span>
                    <textarea
                      value={editDescription}
                      onChange={(changeEvent) =>
                        setEditDescription(changeEvent.target.value)
                      }
                      placeholder="Optional notes"
                      className={TEXTAREA_CLASS}
                    />
                  </label>
                </div>

                {actionError ? <ErrorNotice message={actionError} /> : null}

                <div className="mt-3 flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setActionError(null);
                    }}
                    disabled={isSavingEdit}
                    className="flex h-11 min-h-11 flex-1 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="flex h-11 min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#06c394] active:bg-[#039c76] disabled:opacity-60"
                  >
                    {isSavingEdit ? (
                      <Loader2
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : null}
                    Save Changes
                  </button>
                </div>
              </form>
            ) : (
              <>
                <h2
                  id="event-modal-title"
                  className="mt-3 shrink-0 break-words text-xl font-semibold leading-snug text-white"
                >
                  {event.title}
                </h2>

                <div className="mt-3 flex shrink-0 items-start gap-2 text-sm font-medium leading-snug text-white">
                  <Clock
                    size={16}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-white/60"
                  />
                  <span className="min-w-0 break-words">
                    {formatEventWhen(event)}
                  </span>
                </div>

                {multiDaySummary ? (
                  <div className="mt-2 flex shrink-0 items-center gap-1.5 self-start rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-xs font-semibold leading-none text-white/85">
                    <CalendarDays
                      size={13}
                      strokeWidth={2}
                      aria-hidden="true"
                      className="shrink-0 text-[#04b488]"
                    />
                    <span>{multiDaySummary}</span>
                  </div>
                ) : null}

                {event.location ? (
                  <div className="mt-2 flex shrink-0 items-start gap-2 text-sm leading-snug text-white">
                    <MapPin
                      size={16}
                      strokeWidth={2}
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-white/60"
                    />
                    <span className="min-w-0 break-words">{event.location}</span>
                  </div>
                ) : null}

                {actionError ? <ErrorNotice message={actionError} /> : null}

                <div className="kiosk-scroll mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                  {event.description ? (
                    <div className="rounded-[12px] border border-white/12 bg-white/[0.07] p-3">
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-white">
                        {event.description}
                      </p>
                    </div>
                  ) : null}

                  {isMealieEvent && mealieRecipeKey ? (
                    <div>
                      <button
                        type="button"
                        onClick={() => void handleViewRecipe()}
                        disabled={recipeLoading}
                        className="flex h-11 min-h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-60"
                      >
                        {recipeLoading ? (
                          <Loader2
                            size={16}
                            strokeWidth={2}
                            aria-hidden="true"
                            className="animate-spin"
                          />
                        ) : (
                          <Utensils
                            size={16}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        )}
                        View Recipe
                      </button>
                      {recipeError ? (
                        <ErrorNotice message={recipeError} />
                      ) : null}
                    </div>
                  ) : null}

                  <div className="rounded-[14px] border border-white/12 bg-white/[0.06] p-3">
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/60">
                      Move Event
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleMoveToDate(
                            addDaysToKey(currentEventDateKey, -1),
                          )
                        }
                        disabled={isMoving || !currentEventDateKey}
                        className="flex h-11 min-h-11 items-center justify-center gap-1 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-50"
                      >
                        <ChevronLeft
                          size={16}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        -1 Day
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleMoveToDate(
                            addDaysToKey(currentEventDateKey, 1),
                          )
                        }
                        disabled={isMoving || !currentEventDateKey}
                        className="flex h-11 min-h-11 items-center justify-center gap-1 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-50"
                      >
                        +1 Day
                        <ChevronRight
                          size={16}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onStartPickMoveDay?.(event)}
                      disabled={isMoving}
                      className="mt-2 flex h-11 min-h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-[#04b488]/50 bg-[#04b488]/20 px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-[#04b488]/30 active:bg-[#04b488]/35 disabled:opacity-50"
                    >
                      <CalendarDays
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      Pick Day on Calendar
                    </button>

                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="date"
                        aria-label="Move to date"
                        value={moveTargetDate}
                        onChange={(changeEvent) =>
                          setMoveTargetDate(changeEvent.target.value)
                        }
                        className={`${INPUT_CLASS} min-w-0 flex-1`}
                      />
                      <button
                        type="button"
                        onClick={() => void handleMoveToDate(moveTargetDate)}
                        disabled={isMoving || !moveTargetDate}
                        className="flex h-11 min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-4 text-xs font-semibold text-white transition-colors duration-fast hover:bg-[#06c394] active:bg-[#039c76] disabled:opacity-50"
                      >
                        {isMoving ? (
                          <Loader2
                            size={14}
                            strokeWidth={2}
                            aria-hidden="true"
                            className="animate-spin"
                          />
                        ) : (
                          <Move
                            size={14}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        )}
                        Move
                      </button>
                    </div>
                  </div>

                  {!isMealieEvent ? (
                    <button
                      type="button"
                      onClick={startEditing}
                      className="flex h-11 min-h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
                    >
                      <Pencil size={16} strokeWidth={2} aria-hidden="true" />
                      Edit Event
                    </button>
                  ) : null}

                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDelete(true);
                        setActionError(null);
                      }}
                      className="flex h-11 min-h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-red-400/40 bg-red-500/15 px-4 text-sm font-semibold text-red-100 transition-colors duration-fast hover:bg-red-500/25 active:bg-red-500/30"
                    >
                      <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                      Delete Event
                    </button>
                  ) : (
                    <div className="rounded-[14px] border border-red-400/40 bg-red-500/15 p-3">
                      <p className="text-xs font-semibold leading-snug text-red-50">
                        Delete this event? This cannot be undone.
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDelete(false);
                            setActionError(null);
                          }}
                          disabled={isDeleting}
                          className="flex h-11 min-h-11 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteEvent()}
                          disabled={isDeleting}
                          className="flex h-11 min-h-11 items-center justify-center gap-1.5 rounded-[12px] bg-red-500 px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-red-600 active:bg-red-700 disabled:opacity-60"
                        >
                          {isDeleting ? (
                            <Loader2
                              size={15}
                              strokeWidth={2}
                              aria-hidden="true"
                              className="animate-spin"
                            />
                          ) : (
                            <Trash2
                              size={15}
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                          )}
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <CloseFooterButton onClose={onClose} />
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex shrink-0 items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2">
                {addOpen || pickerOpen ? (
                  <button
                    type="button"
                    onClick={backToDay}
                    aria-label="Back to day"
                    className="touch-target flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
                  >
                    <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}
                <div className="min-w-0">
                  <h2
                    id="event-modal-title"
                    className="break-words text-xl font-semibold leading-snug text-white"
                  >
                    {addOpen
                      ? 'New Event'
                      : pickerOpen
                        ? 'Add Meal'
                        : dayDate
                          ? formatLongDate(dayDate)
                          : activeDateKey || 'Selected day'}
                  </h2>
                  <p className="mt-1 text-xs font-medium text-white/60">
                    {addOpen
                      ? dayDate
                        ? formatLongDate(dayDate)
                        : activeDateKey
                      : pickerOpen
                        ? `Schedule for ${
                            dayDate
                              ? formatLongDate(dayDate)
                              : activeDateKey
                          }`
                        : sortedDayEvents.length === 1
                          ? '1 event'
                          : `${sortedDayEvents.length} events`}
                  </p>
                </div>
              </div>
              <CloseIconButton onClose={onClose} />
            </div>

            {addOpen ? (
              <form
                onSubmit={handleCreateEvent}
                className="mt-3 flex min-h-0 flex-1 flex-col"
              >
                <div className="kiosk-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Title
                    </span>
                    <input
                      type="text"
                      value={addTitle}
                      onChange={(changeEvent) =>
                        setAddTitle(changeEvent.target.value)
                      }
                      placeholder="Event title"
                      className={INPUT_CLASS}
                      autoFocus
                      required
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block min-w-0">
                      <span className="mb-1 block text-xs font-semibold text-white/65">
                        Start date
                      </span>
                      <input
                        type="date"
                        value={addDate}
                        onChange={(changeEvent) => {
                          const nextDate = changeEvent.target.value;
                          setAddDate(nextDate);
                          if (
                            nextDate &&
                            (!addEndDate || addEndDate < nextDate)
                          ) {
                            setAddEndDate(nextDate);
                          }
                        }}
                        className={`${INPUT_CLASS} min-w-0`}
                        required
                      />
                    </label>
                    <label className="block min-w-0">
                      <span className="mb-1 block text-xs font-semibold text-white/65">
                        End date
                      </span>
                      <input
                        type="date"
                        value={addEndDate}
                        min={addDate || undefined}
                        onChange={(changeEvent) =>
                          setAddEndDate(changeEvent.target.value)
                        }
                        className={`${INPUT_CLASS} min-w-0`}
                        required
                      />
                    </label>
                  </div>

                  <AllDayToggle checked={addAllDay} onChange={setAddAllDay} />

                  {!addAllDay ? (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-white/65">
                          Start time
                        </span>
                        <input
                          type="time"
                          value={addStartTime}
                          onChange={(changeEvent) =>
                            setAddStartTime(changeEvent.target.value)
                          }
                          className={INPUT_CLASS}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-white/65">
                          End time
                        </span>
                        <input
                          type="time"
                          value={addEndTime}
                          onChange={(changeEvent) =>
                            setAddEndTime(changeEvent.target.value)
                          }
                          className={INPUT_CLASS}
                        />
                      </label>
                    </div>
                  ) : null}

                  {calendarAccounts.length > 0 ? (
                    <div>
                      <span className="mb-1.5 block text-xs font-semibold text-white/65">
                        Calendar
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {calendarAccounts.map((account) => {
                          const selected = addAccountId === account.id;
                          return (
                            <button
                              key={account.id}
                              type="button"
                              onClick={() => setAddAccountId(account.id)}
                              aria-pressed={selected}
                              className={`${PILL_BASE_CLASS} ${
                                selected
                                  ? 'border-[#04b488] bg-[#04b488]/25'
                                  : 'border-white/15 bg-white/[0.07] hover:bg-white/[0.14]'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: account.color }}
                              />
                              <span className="max-w-[140px] truncate">
                                {account.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Location
                    </span>
                    <input
                      type="text"
                      value={addLocation}
                      onChange={(changeEvent) =>
                        setAddLocation(changeEvent.target.value)
                      }
                      placeholder="Optional location"
                      className={INPUT_CLASS}
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-white/65">
                      Notes
                    </span>
                    <textarea
                      value={addDescription}
                      onChange={(changeEvent) =>
                        setAddDescription(changeEvent.target.value)
                      }
                      placeholder="Optional notes"
                      className={TEXTAREA_CLASS}
                    />
                  </label>
                </div>

                {actionError ? <ErrorNotice message={actionError} /> : null}

                <div className="mt-3 flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddOpen(false);
                      setActionError(null);
                    }}
                    disabled={isSavingAdd}
                    className="flex h-11 min-h-11 flex-1 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAdd}
                    className="flex h-11 min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#06c394] active:bg-[#039c76] disabled:opacity-60"
                  >
                    {isSavingAdd ? (
                      <Loader2
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : null}
                    Save Event
                  </button>
                </div>
              </form>
            ) : pickerOpen ? (
              <div className="mt-3 flex min-h-0 flex-1 flex-col">
                <div
                  role="group"
                  aria-label="Meal type"
                  className="flex shrink-0 flex-wrap gap-1.5"
                >
                  {MEAL_TYPES.map((option) => {
                    const selected = mealType === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setMealType(option.value)}
                        aria-pressed={selected}
                        className={`${PILL_BASE_CLASS} ${
                          selected
                            ? 'border-[#04b488] bg-[#04b488]/25'
                            : 'border-white/15 bg-white/[0.07] hover:bg-white/[0.14]'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative mt-2 shrink-0">
                  <Search
                    size={16}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50"
                  />
                  <input
                    type="search"
                    value={recipeSearch}
                    onChange={(changeEvent) =>
                      setRecipeSearch(changeEvent.target.value)
                    }
                    placeholder="Search recipes"
                    aria-label="Search recipes"
                    className={`${INPUT_CLASS} pl-9`}
                  />
                </div>

                {pickerError ? <ErrorNotice message={pickerError} /> : null}

                <div className="kiosk-scroll mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
                  {pickerLoading ? (
                    <div className="flex items-center justify-center gap-2 rounded-[16px] border border-white/12 bg-white/[0.06] px-4 py-6 text-sm text-white/70">
                      <Loader2
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                      Loading recipes…
                    </div>
                  ) : pickerError && pickerRecipes === null ? (
                    <div className="rounded-[16px] border border-white/12 bg-white/[0.06] px-4 py-5 text-center">
                      <p className="text-sm text-white/70">
                        Recipes are unavailable right now.
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadPickerRecipes()}
                        className="mt-3 flex h-11 min-h-11 w-full items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : filteredRecipes.length === 0 ? (
                    <div className="rounded-[16px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-sm text-white/70">
                      {recipeSearch.trim()
                        ? 'No recipes match your search.'
                        : 'No recipes found.'}
                    </div>
                  ) : (
                    filteredRecipes.map((recipe) => {
                      const busy = schedulingRecipeId === recipe.id;
                      const times = formatRecipeTimes(recipe);
                      return (
                        <button
                          key={recipe.id}
                          type="button"
                          onClick={() => void handleScheduleRecipe(recipe)}
                          disabled={schedulingRecipeId !== null}
                          className="flex min-h-11 w-full items-center gap-3 rounded-[12px] border border-white/12 bg-white/[0.07] p-2 text-left text-white transition-colors duration-fast hover:bg-white/[0.12] active:bg-white/[0.16] disabled:opacity-60"
                        >
                          <RecipeThumbnail
                            imageUrl={recipe.imageUrl}
                            name={recipe.name}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-sm font-semibold leading-snug text-white">
                              {recipe.name}
                            </span>
                            {times ? (
                              <span className="mt-1 flex items-center gap-1 text-xs font-medium leading-tight text-white/65">
                                <Clock
                                  size={12}
                                  strokeWidth={2}
                                  aria-hidden="true"
                                  className="shrink-0"
                                />
                                <span className="truncate">{times}</span>
                              </span>
                            ) : null}
                          </span>
                          <span
                            aria-hidden="true"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.10] text-white"
                          >
                            {busy ? (
                              <Loader2
                                size={16}
                                strokeWidth={2}
                                className="animate-spin"
                              />
                            ) : (
                              <Plus size={16} strokeWidth={2} />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={openAddForm}
                    className="touch-target flex h-11 min-h-11 items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-[#06c394] active:bg-[#039c76]"
                  >
                    <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
                    Add Event
                  </button>
                  <button
                    type="button"
                    onClick={openRecipePicker}
                    className="touch-target flex h-11 min-h-11 items-center justify-center gap-1.5 rounded-[12px] border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/20 active:bg-white/25"
                  >
                    <Utensils size={15} strokeWidth={2} aria-hidden="true" />
                    Add Mealie Recipe
                  </button>
                </div>

                <div className="kiosk-scroll mt-3 min-h-0 flex-1 space-y-2 pr-0.5">
                  {sortedDayEvents.length === 0 ? (
                    <div className="rounded-[16px] border border-dashed border-white/15 bg-[#060809]/60 px-4 py-6 text-center text-sm text-white/70">
                      No events on this day.
                    </div>
                  ) : (
                    sortedDayEvents.map((dayEvent) => (
                      <div
                        key={dayEvent.id}
                        className="flex min-h-11 items-stretch gap-1.5 rounded-[12px] border border-white/12 bg-white/[0.07] p-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectEvent?.(dayEvent)}
                          className="flex min-h-11 min-w-0 flex-1 items-stretch gap-3 rounded-[10px] px-1.5 py-1 text-left text-white transition-colors duration-fast hover:bg-white/[0.08] active:bg-white/[0.12]"
                        >
                          <span
                            aria-hidden="true"
                            className="w-1.5 shrink-0 self-stretch rounded-full"
                            style={{ backgroundColor: dayEvent.color }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold leading-tight text-white/60 tabular-nums">
                              {formatDayEventTime(dayEvent)}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold leading-snug text-white">
                              {dayEvent.kind === 'mealie' ? (
                                <Utensils
                                  size={13}
                                  strokeWidth={2.2}
                                  aria-hidden="true"
                                  className="shrink-0 text-white/80"
                                />
                              ) : null}
                              <span className="min-w-0 break-words">
                                {dayEvent.title}
                              </span>
                            </span>
                            <span className="mt-1 flex items-center gap-1.5 text-xs font-medium text-white/65">
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: dayEvent.color }}
                              />
                              <span className="truncate">
                                {dayEvent.accountLabel}
                              </span>
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(clickEvent) => {
                            clickEvent.stopPropagation();
                            if (onStartPickMoveDay) {
                              onStartPickMoveDay(dayEvent);
                            } else {
                              onSelectEvent?.(dayEvent);
                            }
                          }}
                          aria-label={`Move ${dayEvent.title}`}
                          title="Move event"
                          className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center self-center rounded-[10px] border border-white/15 bg-white/[0.06] text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.22]"
                        >
                          <Move
                            size={16}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <CloseFooterButton onClose={onClose} />
              </>
            )}
          </>
        )}
      </div>

      {recipeDetail ? (
        <RecipeModal
          recipe={recipeDetail}
          onClose={() => setRecipeDetail(null)}
        />
      ) : null}
    </div>
  );
}
