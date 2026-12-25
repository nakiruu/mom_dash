// Shared domain types used by both the Express backend and the React client.
// Keep this file dependency-free so it compiles cleanly in both tsconfigs.

export type CalendarSourceType = 'google-oauth' | 'ics' | 'demo';

export interface CalendarAccountSummary {
  id: string;
  label: string;
  color: string;
  enabledByDefault: boolean;
  sourceType: CalendarSourceType;
  lastSyncedAt: string | null;
  status: 'ok' | 'error' | 'demo';
  error?: string;
}

export interface CalendarEventItem {
  id: string;
  accountId: string;
  accountLabel: string;
  color: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  htmlLink?: string;
  editable?: boolean;
  kind?: 'calendar' | 'mealie';
  mealiePlanId?: string;
  mealieRecipeId?: string;
  mealieRecipeSlug?: string;
  mealType?: string;
}

export interface CreateCalendarEventInput {
  title: string;
  date: string;
  endDate?: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  accountId?: string;
  location?: string;
  description?: string;
}

export interface UpdateCalendarEventInput {
  title?: string;
  date?: string;
  endDate?: string;
  allDay?: boolean;
  startTime?: string;
  endTime?: string;
  accountId?: string;
  location?: string;
  description?: string;
}

export interface ScheduleMealieRecipeInput {
  date: string;
  entryType: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  recipeId?: string;
  recipeSlug?: string;
  recipeName: string;
  imageUrl?: string | null;
}

export interface CalendarResponse {
  accounts: CalendarAccountSummary[];
  events: CalendarEventItem[];
  demoMode: boolean;
  lastSyncedAt: string;
}

export interface MealieRecipeSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  imageUrl: string | null;
  totalTime?: string;
  prepTime?: string;
  performTime?: string;
  recipeYield?: string;
  tags: string[];
  categories: string[];
}

export interface MealieIngredient {
  display: string;
  note?: string;
  quantity?: number;
  unit?: string;
  food?: string;
}

export interface MealieInstruction {
  id?: string;
  title?: string;
  text: string;
}

export interface MealieRecipeDetail extends MealieRecipeSummary {
  ingredients: MealieIngredient[];
  instructions: MealieInstruction[];
  orgUrl?: string;
}

export interface MealieMealPlanItem {
  id: string;
  date: string;
  entryType: string;
  title: string;
  recipeId?: string;
  recipeSlug?: string;
  recipeName?: string;
  imageUrl?: string | null;
}

export interface MealieDashboardResponse {
  configured: boolean;
  demoMode: boolean;
  mealieUrl: string | null;
  mealPlan: MealieMealPlanItem[];
  recipes: MealieRecipeSummary[];
  error?: string;
}

export interface SystemHealthInfo {
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryPercent: number;
  uptimeSeconds: number;
  nodeVersion: string;
  platform: string;
}

export interface AdminStatusResponse {
  authenticated: boolean;
  adminConfigured: boolean;
  googleClientConfigured: boolean;
  accounts: CalendarAccountSummary[];
  mealie: {
    configured: boolean;
    url: string | null;
    reachable: boolean;
    error?: string;
  };
  newsSources: NewsSource[];
  recipeSources: RecipeFeedSource[];
  syncIntervalMs: number;
  system: SystemHealthInfo;
}

export interface RecipeFeedSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  builtIn?: boolean;
}

export interface RecipeFeedItem {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  summary: string;
  link: string;
  publishedAt: string;
  imageUrl?: string | null;
  categories: string[];
}

export interface RecipeFeedResponse {
  sources: RecipeFeedSource[];
  items: RecipeFeedItem[];
  lastSyncedAt: string;
  totalArchived?: number;
  error?: string;
}

export interface RecipeBackfillResponse {
  added: number;
  totalArchived: number;
  sourcesSynced: number;
  error?: string;
}

export interface ImportMealieRecipeInput {
  url: string;
  title?: string;
  summary?: string;
  imageUrl?: string | null;
  categories?: string[];
  sourceName?: string;
}

export interface ImportMealieRecipeResponse {
  recipe: MealieRecipeDetail;
  importedToMealie: boolean;
  message?: string;
}

export interface NewsSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  builtIn?: boolean;
}

export interface NewsArticle {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  summary: string;
  link: string;
  publishedAt: string;
  imageUrl?: string | null;
}

export interface NewsFeedResponse {
  sources: NewsSource[];
  articles: NewsArticle[];
  lastSyncedAt: string;
  error?: string;
}

export type WeatherConditionKind =
  | 'clear'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'snow'
  | 'storm';

export interface WeatherHourlyItem {
  time: string;
  label: string;
  temperature: number;
  condition: WeatherConditionKind;
  conditionLabel: string;
  precipitationProbability: number;
}

export interface WeatherDailyItem {
  date: string;
  dayLabel: string;
  condition: WeatherConditionKind;
  conditionLabel: string;
  tempHigh: number;
  tempLow: number;
  precipitationProbability: number;
}

export interface WeatherResponse {
  locationName: string;
  latitude: number;
  longitude: number;
  unit: 'F' | 'C';
  demoMode: boolean;
  lastSyncedAt: string;
  current: {
    temperature: number;
    feelsLike: number;
    condition: WeatherConditionKind;
    conditionLabel: string;
    humidity: number;
    windSpeed: number;
    windDirectionDeg?: number;
    windUnit: string;
    uvIndex: number;
    precipitationProbability: number;
    pressureHpa: number;
    sunrise: string;
    sunset: string;
  };
  hourly: WeatherHourlyItem[];
  daily: WeatherDailyItem[];
  error?: string;
}

export interface WeatherRadarFrame {
  time: number;
  label: string;
  tileUrlTemplate: string;
  isNowcast: boolean;
}

export interface WeatherRadarResponse {
  source: 'radrview' | 'mrms' | 'rainviewer' | 'nexrad';
  locationName: string;
  latitude: number;
  longitude: number;
  defaultZoom: number;
  lastSyncedAt: string;
  frames: WeatherRadarFrame[];
  error?: string;
}

export interface SportsTeamInfo {
  name: string;
  shortName: string;
  abbreviation: string;
  logoUrl: string;
  score: number;
}

export interface DolphinsGameStatus {
  status: 'live' | 'upcoming' | 'none';
  kickoffIso?: string;
  minutesUntil?: number;
  clockDetail?: string;
  dolphins?: SportsTeamInfo;
  opponent?: SportsTeamInfo;
  demoMode?: boolean;
  lastSyncedAt: string;
}
