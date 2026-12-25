import os from 'node:os';
import { Router, type Request } from 'express';
import type {
  AdminStatusResponse,
  CalendarAccountSummary,
  SystemHealthInfo,
} from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import {
  ADMIN_COOKIE_NAME,
  createRequireAdmin,
  isAdminAuthenticated,
  signSessionToken,
  verifyAdminPin,
} from '../middleware/auth.js';
import {
  buildGoogleAuthUrl,
  exchangeGoogleAuthCode,
  getCalendarData,
} from '../services/googleCalendar.js';
import { checkMealieHealth } from '../services/mealie.js';
import {
  addCustomNewsSource,
  deleteNewsSource,
  getNewsSources,
  toggleNewsSource,
} from '../services/news.js';
import {
  addCustomRecipeSource,
  deleteRecipeSource,
  getRecipeSources,
  toggleRecipeSource,
} from '../services/recipeFeeds.js';

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getSystemHealth(): SystemHealthInfo {
  const memory = process.memoryUsage();
  const totalBytes = os.totalmem();
  const usedBytes = memory.rss;
  return {
    memoryUsedMb: Math.round((usedBytes / 1024 / 1024) * 10) / 10,
    memoryTotalMb: Math.round((totalBytes / 1024 / 1024) * 10) / 10,
    memoryPercent: Math.round((usedBytes / totalBytes) * 1000) / 10,
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
  };
}

function isSecureRequest(req: Request): boolean {
  const forwarded = req.headers['x-forwarded-proto'];
  const forwardedProto =
    typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
  return req.secure || forwardedProto === 'https';
}

function isMealieConfigured(config: AppConfig): boolean {
  return Boolean(config.mealieUrl && config.mealieApiToken);
}

function googleClientConfigured(config: AppConfig): boolean {
  return Boolean(config.googleClientId && config.googleClientSecret);
}

async function loadAccounts(
  config: AppConfig,
  authenticated: boolean,
): Promise<CalendarAccountSummary[]> {
  if (!authenticated) return [];
  try {
    const data = await getCalendarData(config);
    return data.accounts;
  } catch {
    return [];
  }
}

async function loadMealieStatus(
  config: AppConfig,
  authenticated: boolean,
): Promise<AdminStatusResponse['mealie']> {
  const configured = isMealieConfigured(config);
  if (!authenticated || !configured) {
    return { configured, url: null, reachable: false };
  }
  const health = await checkMealieHealth(config);
  return {
    configured,
    url: config.mealieUrl ? config.mealieUrl.trim().replace(/\/+$/, '') : null,
    reachable: health.reachable,
    ...(health.error ? { error: health.error } : {}),
  };
}

function buildStatus(
  config: AppConfig,
  authenticated: boolean,
  accounts: CalendarAccountSummary[],
  mealie: AdminStatusResponse['mealie'],
): AdminStatusResponse {
  return {
    authenticated,
    adminConfigured: Boolean(config.adminPin),
    googleClientConfigured: googleClientConfigured(config),
    accounts: authenticated ? accounts : [],
    mealie: authenticated ? mealie : { ...mealie, url: null, reachable: false },
    newsSources: authenticated ? getNewsSources() : [],
    recipeSources: authenticated ? getRecipeSources() : [],
    syncIntervalMs: config.calendarSyncIntervalMs,
    system: getSystemHealth(),
  };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nextAccountIndex(config: AppConfig): number {
  let max = 0;
  for (const account of config.googleAccounts) {
    const match = /(\d+)$/.exec(account.id);
    if (match) {
      const index = Number(match[1]);
      if (Number.isFinite(index) && index > max) max = index;
    }
  }
  return max > 0 ? max + 1 : config.googleAccounts.length + 1;
}

function renderCallbackPage(options: {
  ok: boolean;
  title: string;
  message: string;
  refreshToken?: string;
  envLines?: string[];
}): string {
  const { ok, title, message, refreshToken, envLines } = options;
  const tokenBlock = refreshToken
    ? `<section class="card"><h2>Refresh token</h2><pre id="token">${escapeHtml(refreshToken)}</pre></section>`
    : '';
  const envBlock =
    envLines && envLines.length > 0
      ? `<section class="card"><h2>Add these lines to your <code>.env</code></h2><pre>${escapeHtml(envLines.join('\n'))}</pre></section>`
      : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 28px 16px; background: #f7f8fa; color: #44475b; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { width: 100%; max-width: 760px; }
  .card { background: #fff; border: 1px solid #e8e9ef; border-radius: 18px; padding: 22px 24px; margin-bottom: 16px; }
  h1 { margin: 0 0 10px; font-size: 22px; color: ${ok ? '#047857' : '#b42318'}; }
  h2 { margin: 0 0 10px; font-size: 14px; text-transform: uppercase; letter-spacing: 0.04em; }
  p { margin: 0; line-height: 1.55; }
  pre { margin: 0; padding: 14px; background: #f0f0f2; border-radius: 10px; font-size: 13px; white-space: pre-wrap; word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; user-select: all; }
  code { background: #f0f0f2; border-radius: 4px; padding: 1px 4px; }
</style>
</head>
<body>
<main>
  <section class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </section>
  ${tokenBlock}
  ${envBlock}
</main>
</body>
</html>`;
}

export function createAdminRouter(getConfig: () => AppConfig): Router {
  const router = Router();
  const requireAdmin = createRequireAdmin(getConfig);

  router.get('/status', async (req, res) => {
    const config = getConfig();
    const authenticated = isAdminAuthenticated(req, config);
    try {
      const [accounts, mealie] = await Promise.all([
        loadAccounts(config, authenticated),
        loadMealieStatus(config, authenticated),
      ]);
      res.json(buildStatus(config, authenticated, accounts, mealie));
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load admin status',
      });
    }
  });

  router.post('/login', (req, res) => {
    const config = getConfig();
    const body: unknown = req.body;
    const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const pin =
      record && typeof record.pin === 'string'
        ? record.pin
        : record && typeof record.password === 'string'
          ? record.password
          : '';

    if (!config.adminPin || !verifyAdminPin(pin, config.adminPin)) {
      res.status(401).json({ error: 'Invalid PIN' });
      return;
    }

    const token = signSessionToken(config.sessionSecret);
    res.cookie(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
      path: '/',
      maxAge: SESSION_MAX_AGE_MS,
    });
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => {
    res.clearCookie(ADMIN_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
      path: '/',
    });
    res.json({ ok: true });
  });

  router.post('/news/sources/:id/toggle', requireAdmin, (req, res) => {
    const source = toggleNewsSource(String(req.params.id ?? ''));
    if (!source) {
      res.status(404).json({ error: 'News source not found' });
      return;
    }
    res.json({ ok: true, sources: getNewsSources() });
  });

  router.post('/news/sources', requireAdmin, (req, res) => {
    const body: unknown = req.body;
    const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const name = record && typeof record.name === 'string' ? record.name.trim() : '';
    const url = record && typeof record.url === 'string' ? record.url.trim() : '';
    if (!name || !isValidHttpUrl(url)) {
      res.status(400).json({ error: 'Name and a valid http(s) URL are required' });
      return;
    }
    try {
      const source = addCustomNewsSource(name, url);
      res.status(201).json({ ok: true, source, sources: getNewsSources() });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid news source',
      });
    }
  });

  router.delete('/news/sources/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id ?? '');
    const existing = getNewsSources().find((source) => source.id === id);
    if (!existing) {
      res.status(404).json({ error: 'News source not found' });
      return;
    }
    if (existing.builtIn) {
      res.status(400).json({ error: 'Built-in news sources cannot be deleted' });
      return;
    }
    if (!deleteNewsSource(id)) {
      res.status(404).json({ error: 'News source not found' });
      return;
    }
    res.json({ ok: true, sources: getNewsSources() });
  });

  router.post('/recipe-sources/:id/toggle', requireAdmin, (req, res) => {
    const source = toggleRecipeSource(String(req.params.id ?? ''));
    if (!source) {
      res.status(404).json({ error: 'Recipe source not found' });
      return;
    }
    res.json({ ok: true, sources: getRecipeSources() });
  });

  router.post('/recipe-sources', requireAdmin, (req, res) => {
    const body: unknown = req.body;
    const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const name = record && typeof record.name === 'string' ? record.name.trim() : '';
    const url = record && typeof record.url === 'string' ? record.url.trim() : '';
    if (!name || !isValidHttpUrl(url)) {
      res.status(400).json({ error: 'Name and a valid http(s) URL are required' });
      return;
    }
    try {
      const source = addCustomRecipeSource(name, url);
      res.status(201).json({ ok: true, source, sources: getRecipeSources() });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid recipe source',
      });
    }
  });

  router.delete('/recipe-sources/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id ?? '');
    const existing = getRecipeSources().find((source) => source.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Recipe source not found' });
      return;
    }
    if (existing.builtIn) {
      res.status(400).json({ error: 'Built-in recipe sources cannot be deleted' });
      return;
    }
    if (!deleteRecipeSource(id)) {
      res.status(404).json({ error: 'Recipe source not found' });
      return;
    }
    res.json({ ok: true, sources: getRecipeSources() });
  });

  router.post('/sync', requireAdmin, async (_req, res) => {
    const config = getConfig();
    try {
      try {
        await getCalendarData(config, true);
      } catch {
        // Status still reports whatever is available when a refresh fails.
      }
      const [accounts, mealie] = await Promise.all([
        loadAccounts(config, true),
        loadMealieStatus(config, true),
      ]);
      res.json(buildStatus(config, true, accounts, mealie));
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to sync',
      });
    }
  });

  router.get('/google/auth-url', requireAdmin, (_req, res) => {
    const config = getConfig();
    if (!googleClientConfigured(config)) {
      res.status(400).json({ error: 'Google OAuth client is not configured' });
      return;
    }
    const url = buildGoogleAuthUrl(config);
    if (!url) {
      res.status(400).json({ error: 'Google OAuth client is not configured' });
      return;
    }
    res.json({ url, redirectUri: config.googleRedirectUri });
  });

  router.get('/google/callback', async (req, res) => {
    const config = getConfig();
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    if (!code) {
      res
        .status(400)
        .type('html')
        .send(
          renderCallbackPage({
            ok: false,
            title: 'Google authorization failed',
            message:
              'The callback did not include an authorization code. Start the flow again from the admin page.',
          }),
        );
      return;
    }
    if (!googleClientConfigured(config)) {
      res
        .status(400)
        .type('html')
        .send(
          renderCallbackPage({
            ok: false,
            title: 'Google OAuth client is not configured',
            message: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env, then restart the server.',
          }),
        );
      return;
    }

    try {
      const result = await exchangeGoogleAuthCode(config, code);
      const refreshToken = result.refreshToken ?? '';

      if (!refreshToken) {
        res
          .status(502)
          .type('html')
          .send(
            renderCallbackPage({
              ok: false,
              title: 'No refresh token returned',
              message:
                'Google did not return a refresh token. Remove the app access at myaccount.google.com/permissions and retry the consent flow.',
            }),
          );
        return;
      }

      const accountIndex = nextAccountIndex(config);
      const envLines = [`GOOGLE_ACCOUNT_${accountIndex}_REFRESH_TOKEN=${refreshToken}`];
      res
        .status(200)
        .type('html')
        .send(
          renderCallbackPage({
            ok: true,
            title: 'Google account connected',
            message: `Copy the refresh token below into your .env file. Also add "${accountIndex}" to GOOGLE_CALENDAR_ACCOUNTS if it is not listed yet, then restart the server.`,
            refreshToken,
            envLines,
          }),
        );
    } catch (error) {
      res
        .status(500)
        .type('html')
        .send(
          renderCallbackPage({
            ok: false,
            title: 'Google token exchange failed',
            message: error instanceof Error ? error.message : 'Unknown error exchanging the code.',
          }),
        );
    }
  });

  return router;
}
