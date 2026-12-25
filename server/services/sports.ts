import type { AppConfig } from '../config.js';
import type { DolphinsGameStatus, SportsTeamInfo } from '../../shared/types.js';

const SCOREBOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const REQUEST_TIMEOUT_MS = 5000;
const ACTIVE_CACHE_TTL_MS = 60_000;
const IDLE_CACHE_TTL_MS = 300_000;
const UPCOMING_WINDOW_MINUTES = 180;

interface SportsCacheEntry {
  data: DolphinsGameStatus;
  expiresAt: number;
}

let sportsCache: SportsCacheEntry | null = null;

export function clearSportsCache(): void {
  sportsCache = null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function isDolphinsTeam(team: Record<string, unknown>): boolean {
  return team.abbreviation === 'MIA' || team.id === '15' || team.id === 15;
}

function logoUrlFor(team: Record<string, unknown>, abbreviation: string): string {
  const logo = asString(team.logo);
  if (logo) return logo;
  const slug = (abbreviation || 'mia').toLowerCase();
  return `https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/${slug}.png`;
}

function buildTeamInfo(competitor: Record<string, unknown>): SportsTeamInfo {
  const team = isObject(competitor.team) ? competitor.team : {};
  const abbreviation = asString(team.abbreviation) ?? '';
  return {
    name: asString(team.displayName) ?? 'Miami Dolphins',
    shortName: asString(team.shortDisplayName) ?? asString(team.name) ?? abbreviation,
    abbreviation,
    logoUrl: logoUrlFor(team, abbreviation),
    score: Number(competitor.score) || 0,
  };
}

export function parseDolphinsFromScoreboard(
  payload: unknown,
  nowMs = Date.now(),
): DolphinsGameStatus {
  const lastSyncedAt = new Date(nowMs).toISOString();
  const empty: DolphinsGameStatus = { status: 'none', lastSyncedAt };
  if (!isObject(payload)) return empty;

  for (const rawEvent of asArray(payload.events)) {
    if (!isObject(rawEvent)) continue;
    const eventDate = asString(rawEvent.date);

    for (const rawCompetition of asArray(rawEvent.competitions)) {
      if (!isObject(rawCompetition)) continue;
      const competitors = asArray(rawCompetition.competitors).filter(isObject);
      const dolphinsIndex = competitors.findIndex((competitor) => {
        const team = isObject(competitor.team) ? competitor.team : null;
        return team !== null && isDolphinsTeam(team);
      });
      if (dolphinsIndex === -1) continue;

      const dolphinsCompetitor = competitors[dolphinsIndex];
      const opponentCompetitor = competitors.find((_, index) => index !== dolphinsIndex);
      if (!dolphinsCompetitor) continue;

      const dolphins = buildTeamInfo(dolphinsCompetitor);
      const opponent = buildTeamInfo(opponentCompetitor ?? {});
      const status = isObject(rawCompetition.status) ? rawCompetition.status : {};
      const statusType = isObject(status.type) ? status.type : {};
      const state = asString(statusType.state);

      if (state === 'in') {
        return {
          status: 'live',
          clockDetail: asString(statusType.shortDetail) ?? asString(statusType.detail) ?? '',
          dolphins,
          opponent,
          lastSyncedAt,
        };
      }

      if (state === 'pre') {
        if (!eventDate) return empty;
        const kickoffMs = Date.parse(eventDate);
        if (!Number.isFinite(kickoffMs)) return empty;
        const minutesUntil = Math.max(0, Math.ceil((kickoffMs - nowMs) / 60000));
        if (minutesUntil <= UPCOMING_WINDOW_MINUTES) {
          return {
            status: 'upcoming',
            kickoffIso: eventDate,
            minutesUntil,
            dolphins,
            opponent,
            lastSyncedAt,
          };
        }
        return empty;
      }

      return empty;
    }
  }

  return empty;
}

function demoTeam(
  name: string,
  shortName: string,
  abbreviation: string,
  score: number,
): SportsTeamInfo {
  return {
    name,
    shortName,
    abbreviation,
    logoUrl: `https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/${abbreviation.toLowerCase()}.png`,
    score,
  };
}

function buildDemoSportsStatus(mode: 'live' | 'upcoming'): DolphinsGameStatus {
  const nowMs = Date.now();
  const lastSyncedAt = new Date(nowMs).toISOString();
  if (mode === 'live') {
    return {
      status: 'live',
      clockDetail: 'Q3 4:12',
      dolphins: demoTeam('Miami Dolphins', 'Dolphins', 'MIA', 17),
      opponent: demoTeam('Buffalo Bills', 'Bills', 'BUF', 14),
      demoMode: true,
      lastSyncedAt,
    };
  }
  const kickoffMs = nowMs + 120 * 60_000;
  return {
    status: 'upcoming',
    kickoffIso: new Date(kickoffMs).toISOString(),
    minutesUntil: 120,
    dolphins: demoTeam('Miami Dolphins', 'Dolphins', 'MIA', 0),
    opponent: demoTeam('Buffalo Bills', 'Bills', 'BUF', 0),
    demoMode: true,
    lastSyncedAt,
  };
}

function isFetchMocked(): boolean {
  const candidate = globalThis.fetch as unknown as { mock?: unknown; _isMockFunction?: unknown };
  return Boolean(candidate && (candidate._isMockFunction === true || candidate.mock !== undefined));
}

export async function getDolphinsStatus(
  config: AppConfig,
  forceRefresh = false,
): Promise<DolphinsGameStatus> {
  if (config.sportsDemoMode === 'live' || config.sportsDemoMode === 'upcoming') {
    return buildDemoSportsStatus(config.sportsDemoMode);
  }

  const nowMs = Date.now();
  if (!forceRefresh && sportsCache && sportsCache.expiresAt > nowMs) {
    return sportsCache.data;
  }

  if (process.env.VITEST && !isFetchMocked()) {
    return { status: 'none', lastSyncedAt: new Date(nowMs).toISOString() };
  }

  let result: DolphinsGameStatus;
  try {
    const response = await fetch(SCOREBOARD_URL, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      result = { status: 'none', lastSyncedAt: new Date(nowMs).toISOString() };
    } else {
      const payload: unknown = await response.json();
      result = parseDolphinsFromScoreboard(payload, nowMs);
    }
  } catch {
    result = { status: 'none', lastSyncedAt: new Date(nowMs).toISOString() };
  }

  const ttl = result.status === 'none' ? IDLE_CACHE_TTL_MS : ACTIVE_CACHE_TTL_MS;
  sportsCache = { data: result, expiresAt: nowMs + ttl };
  return result;
}
