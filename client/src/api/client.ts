import type {
  AdminStatusResponse,
  CalendarEventItem,
  CalendarResponse,
  CreateCalendarEventInput,
  DolphinsGameStatus,
  ImportMealieRecipeInput,
  ImportMealieRecipeResponse,
  MealieDashboardResponse,
  MealieMealPlanItem,
  MealieRecipeDetail,
  NewsFeedResponse,
  NewsSource,
  RecipeBackfillResponse,
  RecipeFeedResponse,
  RecipeFeedSource,
  ScheduleMealieRecipeInput,
  SystemHealthInfo,
  UpdateCalendarEventInput,
  WeatherRadarResponse,
  WeatherResponse,
} from '../../../shared/types';

export interface HealthResponse {
  ok: boolean;
  status: string;
  system: SystemHealthInfo;
}

export interface AdminAuthResponse {
  ok: boolean;
}

export interface GoogleAuthUrlResponse {
  url: string;
  redirectUri: string;
}

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(input, {
      ...init,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network request failed';
    throw new Error(`Request to ${input} failed: ${reason}`);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status} ${res.statusText})`;
    if (data && typeof data === 'object' && 'error' in data) {
      const error = (data as { error?: unknown }).error;
      if (typeof error === 'string' && error.trim()) {
        message = error;
      }
    } else if (text.trim()) {
      message = text.trim().slice(0, 200);
    }
    throw new Error(message);
  }

  if (data === null) {
    throw new Error(`Invalid JSON response from ${input}`);
  }

  return data as T;
}

export function fetchCalendar(refresh = false): Promise<CalendarResponse> {
  const query = refresh ? '?refresh=1' : '';
  return request<CalendarResponse>(`/api/calendar${query}`);
}

export function createCalendarEvent(
  input: CreateCalendarEventInput,
): Promise<CalendarEventItem> {
  return request<CalendarEventItem>('/api/calendar/events', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateCalendarEvent(
  eventId: string,
  input: UpdateCalendarEventInput,
): Promise<CalendarEventItem> {
  return request<CalendarEventItem>(
    `/api/calendar/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export function deleteCalendarEvent(eventId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/api/calendar/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function fetchMealieDashboard(search?: string): Promise<MealieDashboardResponse> {
  const trimmed = search?.trim();
  const query = trimmed ? `?search=${encodeURIComponent(trimmed)}` : '';
  return request<MealieDashboardResponse>(`/api/mealie${query}`);
}

export function scheduleMealieMeal(
  input: ScheduleMealieRecipeInput,
): Promise<MealieMealPlanItem> {
  return request<MealieMealPlanItem>('/api/mealie/mealplan', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function deleteMealieMeal(planId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/api/mealie/mealplan/${encodeURIComponent(planId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function fetchMealieRecipe(slugOrId: string): Promise<MealieRecipeDetail> {
  return request<MealieRecipeDetail>(`/api/mealie/recipes/${encodeURIComponent(slugOrId)}`);
}

export function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health');
}

export function fetchAdminStatus(): Promise<AdminStatusResponse> {
  return request<AdminStatusResponse>('/api/admin/status');
}

export function adminLogin(pin: string): Promise<AdminAuthResponse> {
  return request<AdminAuthResponse>('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export function adminLogout(): Promise<AdminAuthResponse> {
  return request<AdminAuthResponse>('/api/admin/logout', {
    method: 'POST',
  });
}

export function adminTriggerSync(): Promise<AdminStatusResponse> {
  return request<AdminStatusResponse>('/api/admin/sync', {
    method: 'POST',
  });
}

export function fetchGoogleAuthUrl(): Promise<GoogleAuthUrlResponse> {
  return request<GoogleAuthUrlResponse>('/api/google/auth-url');
}

export function fetchWeather(refresh = false): Promise<WeatherResponse> {
  const query = refresh ? '?refresh=1' : '';
  return request<WeatherResponse>(`/api/weather${query}`);
}

export function fetchWeatherRadar(refresh = false): Promise<WeatherRadarResponse> {
  const query = refresh ? '?refresh=1' : '';
  return request<WeatherRadarResponse>(`/api/weather/radar${query}`);
}

export function fetchDolphinsStatus(refresh = false): Promise<DolphinsGameStatus> {
  const query = refresh ? '?refresh=1' : '';
  return request<DolphinsGameStatus>(`/api/sports/dolphins${query}`);
}

export function fetchNews(refresh = false): Promise<NewsFeedResponse> {
  const query = refresh ? '?refresh=1' : '';
  return request<NewsFeedResponse>(`/api/news${query}`);
}

export function toggleAdminNewsSource(
  id: string,
): Promise<{ ok: boolean; sources: NewsSource[] }> {
  return request<{ ok: boolean; sources: NewsSource[] }>(
    `/api/admin/news/sources/${encodeURIComponent(id)}/toggle`,
    {
      method: 'POST',
    },
  );
}

export function addAdminNewsSource(
  name: string,
  url: string,
): Promise<{ ok: boolean; source: NewsSource; sources: NewsSource[] }> {
  return request<{ ok: boolean; source: NewsSource; sources: NewsSource[] }>(
    '/api/admin/news/sources',
    {
      method: 'POST',
      body: JSON.stringify({ name, url }),
    },
  );
}

export function deleteAdminNewsSource(
  id: string,
): Promise<{ ok: boolean; sources: NewsSource[] }> {
  return request<{ ok: boolean; sources: NewsSource[] }>(
    `/api/admin/news/sources/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
}

export function fetchRecipeFeed(
  refresh = false,
  query?: string,
): Promise<RecipeFeedResponse> {
  const params = new URLSearchParams();
  if (refresh) params.set('refresh', '1');
  const trimmed = query?.trim();
  if (trimmed) params.set('q', trimmed);
  const search = params.toString();
  return request<RecipeFeedResponse>(
    `/api/mealie/discover${search ? `?${search}` : ''}`,
  );
}

export function backfillRecipeFeed(): Promise<RecipeBackfillResponse> {
  return request<RecipeBackfillResponse>('/api/mealie/discover/backfill', {
    method: 'POST',
  });
}

export function importMealieRecipe(
  input: ImportMealieRecipeInput,
): Promise<ImportMealieRecipeResponse> {
  return request<ImportMealieRecipeResponse>('/api/mealie/recipes/import', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function previewRecipeFromFeed(
  input: ImportMealieRecipeInput,
): Promise<MealieRecipeDetail> {
  return request<MealieRecipeDetail>('/api/mealie/discover/preview', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function toggleAdminRecipeSource(
  id: string,
): Promise<{ ok: boolean; sources: RecipeFeedSource[] }> {
  return request<{ ok: boolean; sources: RecipeFeedSource[] }>(
    `/api/admin/recipe-sources/${encodeURIComponent(id)}/toggle`,
    {
      method: 'POST',
    },
  );
}

export function addAdminRecipeSource(
  name: string,
  url: string,
): Promise<{ ok: boolean; source: RecipeFeedSource; sources: RecipeFeedSource[] }> {
  return request<{
    ok: boolean;
    source: RecipeFeedSource;
    sources: RecipeFeedSource[];
  }>('/api/admin/recipe-sources', {
    method: 'POST',
    body: JSON.stringify({ name, url }),
  });
}

export function deleteAdminRecipeSource(
  id: string,
): Promise<{ ok: boolean; sources: RecipeFeedSource[] }> {
  return request<{ ok: boolean; sources: RecipeFeedSource[] }>(
    `/api/admin/recipe-sources/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
}
