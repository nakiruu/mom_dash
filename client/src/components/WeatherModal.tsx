import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CloudSun, RefreshCw, X } from 'lucide-react';
import WeatherDashboardView from './WeatherDashboardView';
import type { WeatherRadarResponse, WeatherResponse } from '../../../shared/types';

interface WeatherModalProps {
  open: boolean;
  weather: WeatherResponse | null;
  radar: WeatherRadarResponse | null;
  loading: boolean;
  radarLoading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  onClose: () => void;
}

export default function WeatherModal({
  open,
  weather,
  radar,
  loading,
  radarLoading,
  refreshing,
  error,
  onRefresh,
  onClose,
}: WeatherModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const title = weather?.locationName ? `${weather.locationName} Weather` : 'Weather & Radar';
  const isDemo = Boolean(weather?.demoMode);

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#060809]/65 p-3 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="weather-modal-title"
        className="flex h-[min(calc(100dvh-1.5rem),584px)] w-full max-w-[960px] flex-col overflow-hidden rounded-[22px] border border-white/15 bg-[#060809]/92 text-white shadow-2xl backdrop-blur-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
              aria-hidden="true"
            >
              <CloudSun size={18} strokeWidth={1.9} />
            </span>
            <h2
              id="weather-modal-title"
              className="truncate text-[19px] font-semibold text-white"
            >
              {title}
            </h2>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white ${
                isDemo
                  ? 'border-white/20 bg-white/[0.08]'
                  : 'border-[#04b488]/50 bg-[#04b488]/20'
              }`}
            >
              {isDemo ? 'Demo' : 'Live'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh weather and radar"
              className="inline-flex h-11 min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-60"
            >
              <RefreshCw
                aria-hidden="true"
                size={16}
                strokeWidth={2}
                className={refreshing ? 'animate-spin' : undefined}
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close weather and radar"
              className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
            >
              <X aria-hidden="true" size={20} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          <WeatherDashboardView
            weather={weather}
            radar={radar}
            loading={loading}
            radarLoading={radarLoading}
            refreshing={refreshing}
            error={error}
            onRefresh={onRefresh}
            variant="modal"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
