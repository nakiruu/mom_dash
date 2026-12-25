import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ChefHat,
  CheckCircle2,
  CircleAlert,
  Delete,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Newspaper,
  Plus,
  RefreshCw,
  Rss,
  Server,
  Trash2,
} from 'lucide-react';
import {
  addAdminNewsSource,
  addAdminRecipeSource,
  adminLogin,
  adminLogout,
  adminTriggerSync,
  deleteAdminNewsSource,
  deleteAdminRecipeSource,
  fetchAdminStatus,
  fetchGoogleAuthUrl,
  toggleAdminNewsSource,
  toggleAdminRecipeSource,
} from '../api/client';
import type {
  AdminStatusResponse,
  CalendarAccountSummary,
  SystemHealthInfo,
} from '../../../shared/types';

const GLASS_CARD =
  'rounded-[22px] border border-white/[0.12] bg-[#060809]/62 text-white backdrop-blur-xl shadow-[0_12px_32px_rgba(6,8,9,0.28)]';
const GLASS_PANEL = 'rounded-[16px] border border-white/[0.12] bg-[#060809]/55';
const KEYPAD_BUTTON =
  'flex min-h-[56px] items-center justify-center rounded-[16px] border border-white/15 bg-white/[0.08] font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24] disabled:opacity-50';

const BADGE_TONES = {
  ok: { box: 'border-[#04b488]/60 bg-[#04b488]/15 text-[#7ff0d3]', dot: 'bg-[#04b488]' },
  error: { box: 'border-red-400/50 bg-red-500/15 text-red-200', dot: 'bg-red-400' },
  warn: { box: 'border-amber-400/50 bg-amber-500/15 text-amber-200', dot: 'bg-amber-300' },
  neutral: { box: 'border-white/20 bg-white/[0.06] text-white/70', dot: 'bg-white/40' },
} as const;

type BadgeTone = keyof typeof BADGE_TONES;

function StatusBadge({ tone, label }: { tone: BadgeTone; label: string }) {
  const styles = BADGE_TONES[tone];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${styles.box}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${styles.dot}`} />
      {label}
    </span>
  );
}

const ACCOUNT_BADGES: Record<
  CalendarAccountSummary['status'],
  { tone: BadgeTone; label: string }
> = {
  ok: { tone: 'ok', label: 'OK' },
  error: { tone: 'error', label: 'Error' },
  demo: { tone: 'neutral', label: 'Demo' },
};

function formatDateTime(value: string | null): string {
  if (!value) return 'Never synced';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function formatInterval(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'Not set';
  if (ms >= 3_600_000) {
    const hours = ms / 3_600_000;
    return `Every ${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
  }
  if (ms >= 60_000) {
    const minutes = ms / 60_000;
    return `Every ${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
  }
  if (ms >= 1000) {
    const secs = ms / 1000;
    return `Every ${Number.isInteger(secs) ? secs : secs.toFixed(1)} s`;
  }
  return `Every ${ms} ms`;
}

function formatPlatform(platform: string): string {
  const trimmed = platform.trim();
  if (!trimmed) return 'Unknown';
  const lower = trimmed.toLowerCase();
  if (lower === 'win32') return 'Windows';
  if (lower === 'darwin') return 'macOS';
  if (lower === 'linux') return 'Linux';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function AccountRow({ account }: { account: CalendarAccountSummary }) {
  const badge = ACCOUNT_BADGES[account.status] ?? { tone: 'neutral' as BadgeTone, label: 'Unknown' };
  return (
    <li className={`flex flex-wrap items-start justify-between gap-3 p-3 ${GLASS_PANEL}`}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border border-white/30"
          style={{ backgroundColor: account.color }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="truncate text-sm font-semibold text-white">{account.label}</p>
            <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/65">
              {account.sourceType}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-white/60">
            Last synced: {formatDateTime(account.lastSyncedAt)}
          </p>
          {account.error && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-red-200">
              <CircleAlert aria-hidden="true" size={13} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{account.error}</span>
            </p>
          )}
        </div>
      </div>
      <StatusBadge tone={badge.tone} label={badge.label} />
    </li>
  );
}

function MealieCard({ mealie }: { mealie: AdminStatusResponse['mealie'] }) {
  const reachableTone: BadgeTone = !mealie.configured
    ? 'neutral'
    : mealie.reachable
      ? 'ok'
      : 'error';
  const reachableLabel = !mealie.configured
    ? 'Not checked'
    : mealie.reachable
      ? 'Reachable'
      : 'Unreachable';
  const headerTone: BadgeTone = !mealie.configured
    ? 'neutral'
    : mealie.reachable
      ? 'ok'
      : 'error';
  const headerLabel = !mealie.configured
    ? 'Not configured'
    : mealie.reachable
      ? 'Connected'
      : 'Error';

  return (
    <section aria-labelledby="mealie-integration-heading" className="w-full">
      <div className={`p-6 ${GLASS_CARD}`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
              aria-hidden="true"
            >
              <ChefHat size={18} strokeWidth={1.9} />
            </span>
            <h2 id="mealie-integration-heading" className="text-[16px] font-semibold text-white">
              Mealie Integration
            </h2>
          </div>
          <StatusBadge tone={headerTone} label={headerLabel} />
        </div>

        <dl className="flex flex-col gap-2">
          <div className={`flex items-center justify-between gap-3 px-3 py-2 ${GLASS_PANEL}`}>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-white/55">
              Configured
            </dt>
            <dd className="text-sm font-semibold text-white">
              {mealie.configured ? 'Yes' : 'No'}
            </dd>
          </div>
          <div className={`flex flex-col gap-0.5 px-3 py-2 ${GLASS_PANEL}`}>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-white/55">
              Mealie URL
            </dt>
            <dd className="break-all text-sm font-semibold text-white">
              {mealie.url || 'Not set'}
            </dd>
          </div>
          <div className={`flex items-center justify-between gap-3 px-3 py-2 ${GLASS_PANEL}`}>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-white/55">
              Reachable
            </dt>
            <dd>
              <StatusBadge tone={reachableTone} label={reachableLabel} />
            </dd>
          </div>
        </dl>

        {mealie.error && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            <CircleAlert aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{mealie.error}</span>
          </div>
        )}
      </div>
    </section>
  );
}

interface RssSourceItem {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  builtIn?: boolean;
}

interface RssSourcesCardProps {
  headingId: string;
  title: string;
  icon: React.ReactNode;
  inputIdPrefix: string;
  itemLabel: string;
  emptyMessage: string;
  sources: RssSourceItem[];
  onSourcesChange: (sources: RssSourceItem[]) => void;
  onToggle: (id: string) => Promise<{ ok: boolean; sources: RssSourceItem[] }>;
  onAdd: (
    name: string,
    url: string,
  ) => Promise<{ ok: boolean; sources: RssSourceItem[] }>;
  onDelete: (id: string) => Promise<{ ok: boolean; sources: RssSourceItem[] }>;
}

function RssSourcesCard({
  headingId,
  title,
  icon,
  inputIdPrefix,
  itemLabel,
  emptyMessage,
  sources,
  onSourcesChange,
  onToggle,
  onAdd,
  onDelete,
}: RssSourcesCardProps) {
  const [pendingToggles, setPendingToggles] = useState<Record<string, boolean>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabledCount = sources.filter((source) => source.enabled).length;

  const handleToggle = async (source: RssSourceItem) => {
    if (pendingToggles[source.id]) return;
    setPendingToggles((prev) => ({ ...prev, [source.id]: true }));
    setError(null);
    try {
      const result = await onToggle(source.id);
      onSourcesChange(result.sources);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Unable to update ${itemLabel}.`,
      );
    } finally {
      setPendingToggles((prev) => {
        const next = { ...prev };
        delete next[source.id];
        return next;
      });
    }
  };

  const handleDelete = async (source: RssSourceItem) => {
    if (deletingId) return;
    setDeletingId(source.id);
    setError(null);
    try {
      const result = await onDelete(source.id);
      onSourcesChange(result.sources);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Unable to delete ${itemLabel}.`,
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleAdd = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (!trimmedName || !trimmedUrl) {
      setError('Enter a name and an https:// RSS feed URL.');
      return;
    }
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setError('RSS feed URL must start with http:// or https://.');
      return;
    }
    setAdding(true);
    setError(null);
    try {
      const result = await onAdd(trimmedName, trimmedUrl);
      onSourcesChange(result.sources);
      setName('');
      setUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to add ${itemLabel}.`);
    } finally {
      setAdding(false);
    }
  };

  const inputClass =
    'min-h-[44px] min-w-0 flex-1 select-text rounded-[12px] border border-white/15 bg-white/[0.06] px-3 text-sm text-white placeholder:text-white/40 focus:border-[#04b488]';

  return (
    <section aria-labelledby={headingId} className="w-full">
      <div className={`p-6 ${GLASS_CARD}`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
              aria-hidden="true"
            >
              {icon}
            </span>
            <div className="min-w-0">
              <h2 id={headingId} className="text-[16px] font-semibold text-white">
                {title}
              </h2>
              <p className="text-xs text-white/60">
                {enabledCount} of {sources.length} enabled · tap a source to toggle
              </p>
            </div>
          </div>
          <StatusBadge
            tone={enabledCount > 0 ? 'ok' : 'neutral'}
            label={enabledCount > 0 ? `${enabledCount} Active` : 'All Off'}
          />
        </div>

        {sources.length === 0 ? (
          <p className="rounded-[16px] border border-dashed border-white/15 bg-[#060809]/50 px-3 py-4 text-sm text-white/60">
            {emptyMessage}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {sources.map((source) => {
              const pending = Boolean(pendingToggles[source.id]);
              const deleting = deletingId === source.id;
              return (
                <li key={source.id} className="flex items-stretch gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={source.enabled}
                    aria-label={`${source.enabled ? 'Disable' : 'Enable'} ${source.name}`}
                    disabled={pending}
                    onClick={() => void handleToggle(source)}
                    className={`flex min-h-[56px] min-w-0 flex-1 items-center justify-between gap-3 rounded-[14px] border px-3 py-2 text-left transition-colors duration-fast disabled:opacity-60 ${
                      source.enabled
                        ? 'border-[#04b488]/80 bg-[#04b488]/12 hover:bg-[#04b488]/20'
                        : 'border-white/[0.10] bg-white/[0.04] text-white/60 hover:bg-white/[0.08]'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-sm font-semibold ${
                          source.enabled ? 'text-white' : 'text-white/60'
                        }`}
                      >
                        {source.name}
                      </span>
                      <span className="block truncate text-xs text-white/45">
                        {source.url}
                      </span>
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${
                        source.enabled
                          ? 'border-[#04b488]/60 bg-[#04b488]/15 text-[#7ff0d3]'
                          : 'border-white/15 bg-white/[0.06] text-white/55'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full ${
                          source.enabled ? 'bg-[#04b488]' : 'bg-white/35'
                        }`}
                      />
                      {source.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </button>
                  {!source.builtIn && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(source)}
                      disabled={deleting}
                      aria-label={`Delete ${source.name}`}
                      className="flex min-h-[56px] min-w-[44px] shrink-0 items-center justify-center rounded-[14px] border border-white/15 bg-white/[0.06] px-3 text-white/70 transition-colors duration-fast hover:border-red-400/50 hover:bg-red-500/15 hover:text-red-200 active:bg-red-500/25 disabled:opacity-60"
                    >
                      {deleting ? (
                        <Loader2 aria-hidden="true" size={16} className="animate-spin" />
                      ) : (
                        <Trash2 aria-hidden="true" size={16} strokeWidth={1.9} />
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <form
          onSubmit={(event) => void handleAdd(event)}
          className="mt-3 rounded-[16px] border border-white/[0.12] bg-[#060809]/55 p-3"
        >
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-white/55">
            Add Custom RSS Feed
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor={`${inputIdPrefix}-name`} className="sr-only">
              Source name
            </label>
            <input
              id={`${inputIdPrefix}-name`}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Name"
              autoComplete="off"
              className={inputClass}
            />
            <label htmlFor={`${inputIdPrefix}-url`} className="sr-only">
              RSS feed URL
            </label>
            <input
              id={`${inputIdPrefix}-url`}
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://..."
              autoComplete="off"
              className={`${inputClass} sm:flex-[1.4]`}
            />
            <button
              type="submit"
              disabled={adding}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] bg-[#04b488] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69] disabled:opacity-60"
            >
              {adding ? (
                <Loader2 aria-hidden="true" size={16} className="animate-spin" />
              ) : (
                <Plus aria-hidden="true" size={16} strokeWidth={2} />
              )}
              Add
            </button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            <CircleAlert aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}
      </div>
    </section>
  );
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <div className={`min-w-0 px-3 py-2 ${GLASS_PANEL}`}>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-white/55">{label}</dt>
      <dd className="truncate text-sm font-semibold text-white">{value}</dd>
    </div>
  );
}

function SystemCard({
  system,
  syncIntervalMs,
}: {
  system: SystemHealthInfo;
  syncIntervalMs: number;
}) {
  const percent = Math.max(0, Math.min(100, system.memoryPercent));

  return (
    <section aria-labelledby="system-health-heading" className="w-full">
      <div className={`p-6 ${GLASS_CARD}`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
              aria-hidden="true"
            >
              <Server size={18} strokeWidth={1.9} />
            </span>
            <h2 id="system-health-heading" className="text-[16px] font-semibold text-white">
              SBC System Health
            </h2>
          </div>
          <StatusBadge tone="ok" label="Live" />
        </div>

        <div className={`px-3 py-2.5 ${GLASS_PANEL}`}>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-semibold text-white">
            <span>Memory</span>
            <span className="tabular-nums text-white/80">
              {system.memoryUsedMb} / {system.memoryTotalMb} MB ({percent.toFixed(1)}%)
            </span>
          </div>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent)}
            aria-label="Memory used"
          >
            <div className="h-full rounded-full bg-[#04b488]" style={{ width: `${percent}%` }} />
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-2">
          <StatItem label="Uptime" value={formatUptime(system.uptimeSeconds)} />
          <StatItem label="Node" value={system.nodeVersion} />
          <StatItem label="Platform" value={formatPlatform(system.platform)} />
          <StatItem label="Sync interval" value={formatInterval(syncIntervalMs)} />
        </dl>
      </div>
    </section>
  );
}

const KEYPAD_ROWS: Array<Array<{ digit?: string; action?: 'clear' | 'backspace' }>> = [
  [{ digit: '1' }, { digit: '2' }, { digit: '3' }],
  [{ digit: '4' }, { digit: '5' }, { digit: '6' }],
  [{ digit: '7' }, { digit: '8' }, { digit: '9' }],
  [{ action: 'clear' }, { digit: '0' }, { action: 'backspace' }],
];

export default function AdminPage() {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleAuth, setGoogleAuth] = useState<{ url: string; redirectUri: string } | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);

  const loadStatus = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const next = await fetchAdminStatus();
      setStatus(next);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load admin status.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  const submitLogin = useCallback(async (value: string) => {
    const candidate = value.trim();
    if (!candidate) {
      setLoginError('Enter the Admin PIN.');
      return;
    }
    setSubmitting(true);
    setLoginError(null);
    try {
      await adminLogin(candidate);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid PIN';
      const invalidPin = /invalid pin/i.test(message);
      setLoginError(invalidPin ? 'Invalid PIN' : message);
      if (invalidPin) setPin('');
      setSubmitting(false);
      return;
    }
    setPin('');
    try {
      const next = await fetchAdminStatus();
      setStatus(next);
      setLoadError(null);
      setActionError(null);
      setActionNotice(null);
      setGoogleError(null);
      setGoogleAuth(null);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Signed in, but could not refresh admin status.',
      );
    } finally {
      setSubmitting(false);
    }
  }, []);

  const pressDigit = useCallback(
    (digit: string) => {
      if (submitting) return;
      setPin((prev) => (prev.length >= 32 ? prev : prev + digit));
      setLoginError(null);
    },
    [submitting],
  );

  const pressBackspace = useCallback(() => {
    if (submitting) return;
    setPin((prev) => prev.slice(0, -1));
    setLoginError(null);
  }, [submitting]);

  const pressClear = useCallback(() => {
    if (submitting) return;
    setPin('');
    setLoginError(null);
  }, [submitting]);

  const onLoginScreen = Boolean(status) && !status?.authenticated && !loading;

  useEffect(() => {
    if (!onLoginScreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        if (!submitting) {
          setPin((prev) => (prev.length >= 32 ? prev : prev + event.key));
          setLoginError(null);
        }
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        if (!submitting) {
          setPin((prev) => prev.slice(0, -1));
          setLoginError(null);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (!submitting) {
          setPin('');
          setLoginError(null);
        }
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (!submitting) void submitLogin(pin);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onLoginScreen, pin, submitting, submitLogin]);

  const handleLogout = async () => {
    setLoggingOut(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await adminLogout();
      setStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      setGoogleAuth(null);
      setGoogleError(null);
      setLoginError(null);
      setPin('');
      try {
        const next = await fetchAdminStatus();
        setStatus(next);
        setLoadError(null);
      } catch {
        // Keep the optimistic signed-out state if the status refresh fails.
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Logout failed.');
    } finally {
      setLoggingOut(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const next = await adminTriggerSync();
      setStatus(next);
      setActionNotice('Sync completed. Account status below is up to date.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Sync failed.');
      try {
        const next = await fetchAdminStatus();
        if (!next.authenticated) setStatus(next);
      } catch {
        // Ignore secondary status refresh failures.
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleGoogleConnect = async () => {
    setGoogleLoading(true);
    setGoogleError(null);
    try {
      const result = await fetchGoogleAuthUrl();
      setGoogleAuth(result);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setGoogleError(err instanceof Error ? err.message : 'Unable to start Google sign-in.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const authenticated = Boolean(status?.authenticated);
  const dotCount = Math.max(4, pin.length);

  return (
    <div className="relative h-dvh w-screen overflow-hidden text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: "url('/images/scenic-panel.jpg')" }}
      />
      <div aria-hidden="true" className="absolute inset-0 bg-[#060809]/35" />

      <div className="kiosk-scroll relative z-10 h-full w-full overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[1000px] flex-col px-4 pb-10 pt-4">
          <header className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-[22px] border border-white/[0.12] bg-[#060809]/70 px-4 py-3 text-white backdrop-blur-xl">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
                aria-hidden="true"
              >
                <KeyRound size={19} strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <h1 className="text-[21px] font-semibold leading-tight text-white">
                  Mom Dashboard Admin
                </h1>
                <p className="text-xs text-white/60">
                  Kiosk settings, integrations and system health
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {authenticated && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSync()}
                    disabled={syncing}
                    aria-label="Sync now"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-[#04b488] px-4 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(4,180,136,0.3)] transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69] disabled:opacity-60"
                  >
                    <RefreshCw
                      aria-hidden="true"
                      size={16}
                      strokeWidth={2}
                      className={syncing ? 'animate-spin' : undefined}
                    />
                    {syncing ? 'Syncing…' : 'Sync Now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    disabled={loggingOut}
                    aria-label="Logout"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] border border-white/15 bg-white/[0.08] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24] disabled:opacity-60"
                  >
                    {loggingOut ? (
                      <Loader2 aria-hidden="true" size={16} className="animate-spin" />
                    ) : (
                      <LogOut aria-hidden="true" size={16} strokeWidth={2} />
                    )}
                    Logout
                  </button>
                </>
              )}
              <Link
                to="/"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] border border-white/15 bg-white/[0.08] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24]"
              >
                <ArrowLeft aria-hidden="true" size={17} strokeWidth={2} />
                Back to Kiosk
              </Link>
            </div>
          </header>

          {loading && !status ? (
            <main
              role="status"
              className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-sm text-white/70"
            >
              <Loader2 aria-hidden="true" size={24} className="animate-spin" />
              Checking admin status…
            </main>
          ) : !status ? (
            <main className="flex flex-1 items-center justify-center py-10">
              <section role="alert" className="w-full max-w-[460px]">
                <div className={`flex flex-col items-center p-6 text-center ${GLASS_CARD}`}>
                  <span
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-red-400/40 bg-red-500/15 text-red-200"
                    aria-hidden="true"
                  >
                    <CircleAlert size={22} strokeWidth={1.9} />
                  </span>
                  <h2 className="mt-3 text-lg font-semibold text-white">
                    Could not load admin status
                  </h2>
                  <p className="mt-1 break-words text-sm text-white/65">
                    {loadError ?? 'The server did not respond.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadStatus(true)}
                    className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-[#04b488] px-5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69]"
                  >
                    <RefreshCw aria-hidden="true" size={16} strokeWidth={2} />
                    Retry
                  </button>
                </div>
              </section>
            </main>
          ) : !status.authenticated ? (
            <main className="flex flex-1 items-start justify-center pt-4">
              <section aria-labelledby="admin-login-heading" className="w-full max-w-[430px]">
                <div className={`p-6 ${GLASS_CARD}`}>
                  <div className="mb-4 flex items-center gap-2.5">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
                      aria-hidden="true"
                    >
                      <Lock size={19} strokeWidth={1.9} />
                    </span>
                    <div>
                      <h2 id="admin-login-heading" className="text-lg font-semibold text-white">
                        Admin Sign In
                      </h2>
                      <p className="text-xs text-white/60">
                        Manage integrations and kiosk health.
                      </p>
                    </div>
                  </div>

                  {!status.adminConfigured && (
                    <div
                      role="status"
                      className="mb-4 flex items-start gap-2 rounded-[12px] border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-100"
                    >
                      <Info aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
                      <span>Set ADMIN_PIN in .env on the host to enable admin sign-in.</span>
                    </div>
                  )}

                  <p
                    id="admin-pin-prompt"
                    className="mb-2 text-center text-[15px] font-semibold text-white/90"
                  >
                    Enter Admin PIN
                  </p>

                  <div
                    role="status"
                    aria-live="polite"
                    aria-label={`${pin.length} PIN digit${pin.length === 1 ? '' : 's'} entered`}
                    aria-describedby="admin-pin-prompt"
                    className="flex min-h-[60px] flex-wrap items-center justify-center gap-2.5 rounded-[16px] border border-white/[0.12] bg-[#060809]/60 px-4 py-3"
                  >
                    {Array.from({ length: dotCount }, (_, index) => {
                      const filled = index < pin.length;
                      return (
                        <span
                          key={index}
                          aria-hidden="true"
                          className={`h-4 w-4 rounded-full transition-all duration-150 ${
                            filled ? 'scale-110' : 'border-2 border-white/20 bg-transparent'
                          }`}
                          style={
                            filled
                              ? {
                                  backgroundColor: '#04b488',
                                  boxShadow: '0 0 12px rgba(4,180,136,0.8)',
                                }
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>

                  {loginError && (
                    <div
                      id="admin-login-error"
                      role="alert"
                      className="mt-3 flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                    >
                      <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">{loginError}</span>
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-3 gap-2.5">
                    {KEYPAD_ROWS.flat().map((key) => {
                      if (key.digit) {
                        return (
                          <button
                            key={key.digit}
                            type="button"
                            onClick={() => pressDigit(key.digit as string)}
                            disabled={submitting}
                            aria-label={`Digit ${key.digit}`}
                            className={`${KEYPAD_BUTTON} text-xl`}
                          >
                            {key.digit}
                          </button>
                        );
                      }
                      if (key.action === 'clear') {
                        return (
                          <button
                            key="clear"
                            type="button"
                            onClick={pressClear}
                            disabled={submitting}
                            aria-label="Clear PIN"
                            className={`${KEYPAD_BUTTON} text-sm uppercase tracking-wide text-white/80`}
                          >
                            Clear
                          </button>
                        );
                      }
                      return (
                        <button
                          key="backspace"
                          type="button"
                          onClick={pressBackspace}
                          disabled={submitting}
                          aria-label="Backspace"
                          className={`${KEYPAD_BUTTON} text-sm uppercase tracking-wide text-white/80`}
                        >
                          <Delete aria-hidden="true" size={22} strokeWidth={2} />
                          <span className="sr-only">Backspace</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => void submitLogin(pin)}
                    disabled={submitting}
                    className="mt-3 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-[#04b488] px-4 text-[16px] font-semibold text-white shadow-[0_8px_24px_rgba(4,180,136,0.3)] transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69] disabled:opacity-60"
                  >
                    {submitting ? (
                      <Loader2 aria-hidden="true" size={18} className="animate-spin" />
                    ) : (
                      <Lock size={18} strokeWidth={2} aria-hidden="true" />
                    )}
                    {submitting ? 'Unlocking…' : 'Unlock'}
                  </button>

                  <p className="mt-4 text-center text-xs text-white/55">
                    PIN is managed via .env on the host.
                  </p>
                </div>
              </section>
            </main>
          ) : (
            <main className="flex flex-1 flex-col gap-4 pt-4">
              <div
                className={`flex items-start gap-2 px-3 py-2.5 text-sm text-white/80 ${GLASS_PANEL}`}
              >
                <Info aria-hidden="true" size={17} className="mt-0.5 shrink-0 text-white/55" />
                <p>
                  All account credentials and integrations are controlled via .env on the host.
                </p>
              </div>

              {loadError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                >
                  <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">{loadError}</span>
                  <button
                    type="button"
                    onClick={() => void loadStatus(false)}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/15 bg-white/[0.08] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24]"
                  >
                    Retry
                  </button>
                </div>
              )}

              {actionError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                >
                  <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">{actionError}</span>
                </div>
              )}

              {actionNotice && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-[12px] border border-[#04b488]/60 bg-[#04b488]/15 px-3 py-2 text-sm text-[#c9fbee]"
                >
                  <CheckCircle2
                    aria-hidden="true"
                    size={17}
                    strokeWidth={2}
                    className="mt-0.5 shrink-0 text-[#04b488]"
                  />
                  <span className="min-w-0 break-words">{actionNotice}</span>
                </div>
              )}

              <section aria-labelledby="calendar-accounts-heading" className="w-full">
                <div className={`p-6 ${GLASS_CARD}`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
                        aria-hidden="true"
                      >
                        <CalendarDays size={18} strokeWidth={1.9} />
                      </span>
                      <div className="min-w-0">
                        <h2
                          id="calendar-accounts-heading"
                          className="text-[16px] font-semibold text-white"
                        >
                          Google Calendar Accounts
                        </h2>
                        <p className="text-xs text-white/60">
                          {status.accounts.length}{' '}
                          {status.accounts.length === 1 ? 'account' : 'accounts'} configured
                        </p>
                      </div>
                    </div>

                    {status.googleClientConfigured && (
                      <button
                        type="button"
                        onClick={() => void handleGoogleConnect()}
                        disabled={googleLoading}
                        aria-label="Connect Google Account (Get Refresh Token)"
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] border border-white/15 bg-white/[0.08] px-4 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24] disabled:opacity-60"
                      >
                        {googleLoading ? (
                          <Loader2 aria-hidden="true" size={16} className="animate-spin" />
                        ) : (
                          <KeyRound aria-hidden="true" size={16} strokeWidth={2} />
                        )}
                        Connect Google Account (Get Refresh Token)
                      </button>
                    )}
                  </div>

                  {status.accounts.length === 0 ? (
                    <p className="rounded-[16px] border border-dashed border-white/15 bg-[#060809]/50 px-3 py-4 text-sm text-white/60">
                      No calendar accounts are configured yet.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {status.accounts.map((account) => (
                        <AccountRow key={account.id} account={account} />
                      ))}
                    </ul>
                  )}

                  {googleAuth && (
                    <div className="mt-3 rounded-[16px] border border-white/[0.12] bg-[#060809]/55 p-3">
                      <p className="text-xs font-semibold text-white">Google OAuth URL</p>
                      <p
                        className="mt-1 select-text break-all text-xs text-white/75"
                        style={{ userSelect: 'text' }}
                      >
                        {googleAuth.url}
                      </p>
                      {googleAuth.redirectUri && (
                        <p className="mt-2 text-[11px] text-white/55">
                          Redirect URI:{' '}
                          <span
                            className="select-text break-all font-mono text-white/80"
                            style={{ userSelect: 'text' }}
                          >
                            {googleAuth.redirectUri}
                          </span>
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <a
                          href={googleAuth.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-white/15 bg-white/[0.08] px-3 text-xs font-semibold text-white transition-colors duration-fast hover:bg-white/[0.16] active:bg-white/[0.24]"
                        >
                          <ExternalLink aria-hidden="true" size={14} strokeWidth={2} />
                          Open Google consent page
                        </a>
                        <p className="min-w-0 flex-1 text-[11px] text-white/60">
                          After approving access, copy the refresh token into{' '}
                          <span className="font-semibold text-white">GOOGLE_REFRESH_TOKEN</span> in
                          .env.
                        </p>
                      </div>
                    </div>
                  )}

                  {googleError && (
                    <div
                      role="alert"
                      className="mt-3 flex items-start gap-2 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                    >
                      <CircleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">{googleError}</span>
                    </div>
                  )}

                  {!status.googleClientConfigured && (
                    <p className="mt-3 rounded-[16px] border border-white/[0.12] bg-[#060809]/50 px-3 py-2 text-xs text-white/60">
                      Google OAuth client is not configured. Set GOOGLE_CLIENT_ID,
                      GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI in .env to enable account
                      connections.
                    </p>
                  )}
                </div>
              </section>

              <RssSourcesCard
                headingId="news-sources-heading"
                title="News Sources"
                icon={<Newspaper size={18} strokeWidth={1.9} />}
                inputIdPrefix="news-source"
                itemLabel="news source"
                emptyMessage="No news sources are configured yet. Add a custom RSS feed below."
                sources={status.newsSources ?? []}
                onSourcesChange={(sources) =>
                  setStatus((prev) => (prev ? { ...prev, newsSources: sources } : prev))
                }
                onToggle={toggleAdminNewsSource}
                onAdd={addAdminNewsSource}
                onDelete={deleteAdminNewsSource}
              />

              <RssSourcesCard
                headingId="recipe-sources-heading"
                title="Recipe RSS Sources"
                icon={<Rss size={18} strokeWidth={1.9} />}
                inputIdPrefix="recipe-source"
                itemLabel="recipe source"
                emptyMessage="No recipe sources are configured yet. Add a custom RSS feed below."
                sources={status.recipeSources ?? []}
                onSourcesChange={(sources) =>
                  setStatus((prev) => (prev ? { ...prev, recipeSources: sources } : prev))
                }
                onToggle={toggleAdminRecipeSource}
                onAdd={addAdminRecipeSource}
                onDelete={deleteAdminRecipeSource}
              />

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <MealieCard mealie={status.mealie} />
                <SystemCard system={status.system} syncIntervalMs={status.syncIntervalMs} />
              </div>
            </main>
          )}
        </div>
      </div>
    </div>
  );
}
