import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CircleAlert,
  Loader2,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Wind,
} from 'lucide-react';
import type { WeatherRadarFrame, WeatherRadarResponse } from '../../../shared/types';

const TILE_SIZE = 256;
const GRID_COLS = 5;
const GRID_ROWS = 4;
const MIN_ZOOM = 5;
const MAX_ZOOM = 9;
const FRAME_MS = 650;
const LAST_FRAME_PAUSE_MS = 1400;
const BASEMAP_URL = 'https://basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
const LABELS_URL = 'https://basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png';
const RADAR_OPACITY = 0.82;
const WIND_PARTICLE_COUNT = 140;
const WIND_FRAME_MS = 33;
const WIND_COLOR = 'rgba(255, 255, 255, 0.22)';
const WIND_FADE_ALPHA = 0.06;
const WIND_DEFAULT_SPEED = 8;
const WIND_DEFAULT_DIRECTION_DEG = 245;
const DBZ_MIN = 10;
const DBZ_MAX = 65;
const DBZ_GRADIENT =
  'linear-gradient(90deg, #38bdf8 0%, #22c55e 18%, #eab308 45%, #f97316 64%, #ef4444 82%, #d946ef 100%)';
const DBZ_STOPS = [10, 20, 35, 45, 55, 65] as const;
const FALLBACK_CENTER = { lat: 39.8283, lon: -98.5795 };
const FALLBACK_ZOOM = 6;

const SOURCE_LABELS: Record<WeatherRadarResponse['source'], string> = {
  radrview: 'RadrView',
  mrms: 'MRMS · 1km',
  rainviewer: 'RainViewer',
  nexrad: 'NEXRAD',
};

interface RadarPoint {
  lat: number;
  lon: number;
}

interface TilePoint {
  x: number;
  y: number;
}

interface TilePlacement {
  key: string;
  x: number;
  y: number;
  left: number;
  top: number;
}

export interface RadarMapProps {
  radar: WeatherRadarResponse | null;
  loading?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  windSpeed?: number;
  windDirectionDeg?: number;
  className?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Convert geographic coordinates to fractional XYZ tile coordinates at a zoom
 * level using the Web Mercator projection (256px tiles).
 */
export function latLonToTileFraction(lat: number, lon: number, zoom: number): TilePoint {
  const scale = 2 ** zoom;
  const clampedLat = clamp(lat, -85.05112878, 85.05112878);
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lon + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function tileFractionToLatLon(x: number, y: number, zoom: number): RadarPoint {
  const scale = 2 ** zoom;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  const lon = ((((x / scale) * 360 - 180 + 180) % 360) + 360) % 360 - 180;
  return { lat, lon };
}

function buildTileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function hasTilePlaceholders(template: string): boolean {
  return template.includes('{z}') && template.includes('{x}') && template.includes('{y}');
}

interface IconButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
}

function IconButton({ label, onClick, disabled = false, active, children }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[11px] border transition-colors duration-fast active:bg-white/[0.26] disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-[#04b488]/50 bg-[#04b488]/20 text-[#6ee7c8] hover:bg-[#04b488]/30'
          : 'border-white/15 bg-white/[0.09] text-white hover:bg-white/[0.18]'
      }`}
    >
      {children}
    </button>
  );
}

interface WindParticle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  speedVar: number;
  wobblePhase: number;
  wobbleSpeed: number;
  wobbleAmp: number;
}

function seedWindParticle(width: number, height: number): WindParticle {
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    age: Math.random() * 30,
    maxAge: 50 + Math.random() * 90,
    speedVar: 0.75 + Math.random() * 0.5,
    wobblePhase: Math.random() * Math.PI * 2,
    wobbleSpeed: 0.02 + Math.random() * 0.03,
    wobbleAmp: 0.12 + Math.random() * 0.3,
  };
}

interface WindStreamlinesProps {
  width: number;
  height: number;
  speed: number;
  directionDeg: number;
  enabled: boolean;
}

function WindStreamlines({
  width,
  height,
  speed,
  directionDeg,
  enabled,
}: WindStreamlinesProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    if (width <= 0 || height <= 0) return;

    canvas.width = width;
    canvas.height = height;

    if (!enabled) {
      context.clearRect(0, 0, width, height);
      return;
    }

    // Meteorological wind direction is where the wind blows FROM, so the flow
    // vector points 180 degrees opposite.
    const flowRad = (((directionDeg + 180) % 360) * Math.PI) / 180;
    const dirX = Math.sin(flowRad);
    const dirY = -Math.cos(flowRad);
    const perpX = -dirY;
    const perpY = dirX;
    const baseSpeed = 0.5 + clamp(speed, 0, 70) * 0.085;

    const particles: WindParticle[] = [];
    for (let i = 0; i < WIND_PARTICLE_COUNT; i += 1) {
      particles.push(seedWindParticle(width, height));
    }

    const tick = () => {
      if (document.hidden) return;

      context.globalCompositeOperation = 'destination-out';
      context.fillStyle = `rgba(0, 0, 0, ${WIND_FADE_ALPHA})`;
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = 'source-over';

      context.strokeStyle = WIND_COLOR;
      context.lineWidth = 1;
      context.lineCap = 'round';
      context.beginPath();

      for (let i = 0; i < particles.length; i += 1) {
        const particle = particles[i];
        if (!particle) continue;
        const curve =
          Math.sin(particle.age * particle.wobbleSpeed + particle.wobblePhase) *
          particle.wobbleAmp;
        const step = baseSpeed * particle.speedVar;
        const nextX = particle.x + (dirX + perpX * curve) * step;
        const nextY = particle.y + (dirY + perpY * curve) * step;

        context.moveTo(particle.x, particle.y);
        context.lineTo(nextX, nextY);

        particle.x = nextX;
        particle.y = nextY;
        particle.age += 1;

        if (
          particle.age > particle.maxAge ||
          nextX < -8 ||
          nextX > width + 8 ||
          nextY < -8 ||
          nextY > height + 8
        ) {
          const fresh = seedWindParticle(width, height);
          fresh.age = 0;
          particles[i] = fresh;
        }
      }

      context.stroke();
    };

    const timer = window.setInterval(tick, WIND_FRAME_MS);
    return () => window.clearInterval(timer);
  }, [width, height, speed, directionDeg, enabled]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}

interface RadarViewportProps {
  radar: WeatherRadarResponse | null;
  frames: WeatherRadarFrame[];
  frameIndex: number;
  onFrameIndexChange: (index: number) => void;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  zoom: number;
  onZoomChange: (updater: (current: number) => number) => void;
  center: RadarPoint;
  onCenterChange: (center: RadarPoint) => void;
  onRecenter: () => void;
  loading: boolean;
  refreshing: boolean;
  onRefresh?: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  onCloseExpanded: () => void;
  windSpeed: number;
  windDirectionDeg: number;
  windEnabled: boolean;
  onWindEnabledChange: (enabled: boolean) => void;
}

function RadarViewport({
  radar,
  frames,
  frameIndex,
  onFrameIndexChange,
  playing,
  onPlayingChange,
  zoom,
  onZoomChange,
  center,
  onCenterChange,
  onRecenter,
  loading,
  refreshing,
  onRefresh,
  expanded,
  onToggleExpanded,
  onCloseExpanded,
  windSpeed,
  windDirectionDeg,
  windEnabled,
  onWindEnabledChange,
}: RadarViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startCenter: TilePoint;
  } | null>(null);
  const preloadRef = useRef<HTMLImageElement[]>([]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const zoomLevel = clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM);
  const worldTiles = 2 ** zoomLevel;
  const centerFrac = latLonToTileFraction(center.lat, center.lon, zoomLevel);
  const cameraX = centerFrac.x * TILE_SIZE - size.width / 2;
  const cameraY = centerFrac.y * TILE_SIZE - size.height / 2;

  const tiles = useMemo<TilePlacement[]>(() => {
    if (size.width <= 0 || size.height <= 0) return [];
    const startX = Math.floor(cameraX / TILE_SIZE);
    const startY = Math.floor(cameraY / TILE_SIZE);
    const list: TilePlacement[] = [];
    for (let row = 0; row < GRID_ROWS; row += 1) {
      for (let col = 0; col < GRID_COLS; col += 1) {
        const tileX = startX + col;
        const tileY = startY + row;
        if (tileY < 0 || tileY >= worldTiles) continue;
        const wrappedX = ((tileX % worldTiles) + worldTiles) % worldTiles;
        list.push({
          key: `${row}-${col}`,
          x: wrappedX,
          y: tileY,
          left: tileX * TILE_SIZE - cameraX,
          top: tileY * TILE_SIZE - cameraY,
        });
      }
    }
    return list;
  }, [cameraX, cameraY, size.width, size.height, worldTiles]);

  const safeIndex = frames.length > 0 ? clamp(frameIndex, 0, frames.length - 1) : 0;
  const frame = frames[safeIndex] ?? null;
  const radarTemplate = frame?.tileUrlTemplate ?? '';
  const showRadarTiles = Boolean(frame) && hasTilePlaceholders(radarTemplate) && tiles.length > 0;

  // Preload the tile grid for every other radar frame in small batches so the
  // animation loop swaps frames without flicker (and without hammering the SBC).
  useEffect(() => {
    if (!radar || frames.length <= 1 || tiles.length === 0) {
      preloadRef.current = [];
      return;
    }
    const templates = frames
      .map((item) => item.tileUrlTemplate)
      .filter((template) => hasTilePlaceholders(template));
    if (templates.length <= 1) return;

    let cancelled = false;
    let timer = 0;
    let index = 0;
    const loaded: HTMLImageElement[] = [];

    const pump = () => {
      if (cancelled || index >= templates.length) return;
      const template = templates[index];
      index += 1;
      if (template) {
        for (const tile of tiles) {
          const image = new Image();
          image.decoding = 'async';
          image.src = buildTileUrl(template, zoomLevel, tile.x, tile.y);
          loaded.push(image);
        }
      }
      preloadRef.current = loaded;
      timer = window.setTimeout(pump, 80);
    };

    const startTimer = window.setTimeout(pump, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(timer);
    };
  }, [radar, frames, tiles, zoomLevel]);

  const homePosition = useMemo(() => {
    if (!radar || size.width <= 0 || size.height <= 0) return null;
    const homeFrac = latLonToTileFraction(radar.latitude, radar.longitude, zoomLevel);
    let deltaX = homeFrac.x - centerFrac.x;
    if (deltaX > worldTiles / 2) deltaX -= worldTiles;
    if (deltaX < -worldTiles / 2) deltaX += worldTiles;
    const x = size.width / 2 + deltaX * TILE_SIZE;
    const y = size.height / 2 + (homeFrac.y - centerFrac.y) * TILE_SIZE;
    if (x < -28 || x > size.width + 28 || y < -28 || y > size.height + 28) return null;
    return { x, y };
  }, [radar, size.width, size.height, zoomLevel, centerFrac.x, centerFrac.y, worldTiles]);

  const resetDrag = (pointerId?: number) => {
    if (pointerId !== undefined && dragRef.current?.pointerId !== pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startCenter: latLonToTileFraction(center.lat, center.lon, zoomLevel),
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort on older touch browsers.
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const world = 2 ** zoomLevel;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    const nextY = clamp(drag.startCenter.y - deltaY / TILE_SIZE, 0, world - 0.000001);
    const rawX = drag.startCenter.x - deltaX / TILE_SIZE;
    const nextX = ((rawX % world) + world) % world;
    onCenterChange(tileFractionToLatLon(nextX, nextY, zoomLevel));
  };

  const sourceLabel = radar ? SOURCE_LABELS[radar.source] : 'Radar';
  const sourceError = radar?.error?.trim();
  const initialLoading = loading && !radar;
  const showUnavailable = !radar && !loading;
  const maxIndex = Math.max(0, frames.length - 1);
  const progressPct = maxIndex > 0 ? (safeIndex / maxIndex) * 100 : 0;
  const canAnimate = frames.length > 1;
  const isPlaying = playing && canAnimate;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#0b1114]"
      data-no-swipe="true"
    >
      <div
        className={`absolute inset-0 touch-none select-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => resetDrag(event.pointerId)}
        onPointerCancel={(event) => resetDrag(event.pointerId)}
        onLostPointerCapture={(event) => resetDrag(event.pointerId)}
      >
        {tiles.map((tile) => (
          <img
            key={`base-${zoomLevel}-${tile.x}-${tile.y}`}
            src={buildTileUrl(BASEMAP_URL, zoomLevel, tile.x, tile.y)}
            alt=""
            draggable={false}
            className="pointer-events-none absolute left-0 top-0 h-[256px] w-[256px] max-w-none select-none"
            style={{ transform: `translate3d(${tile.left}px, ${tile.top}px, 0)` }}
          />
        ))}

        {showRadarTiles && (
          <div
            className="pointer-events-none absolute inset-0"
            style={{ opacity: RADAR_OPACITY }}
          >
            {tiles.map((tile) => (
              <img
                key={`radar-${zoomLevel}-${tile.x}-${tile.y}`}
                src={buildTileUrl(radarTemplate, zoomLevel, tile.x, tile.y)}
                alt=""
                draggable={false}
                decoding="async"
                className="pointer-events-none absolute left-0 top-0 h-[256px] w-[256px] max-w-none select-none"
                style={{ transform: `translate3d(${tile.left}px, ${tile.top}px, 0)` }}
              />
            ))}
          </div>
        )}

        <WindStreamlines
          width={size.width}
          height={size.height}
          speed={windSpeed}
          directionDeg={windDirectionDeg}
          enabled={windEnabled}
        />

        {/* Labels sandwich: sharp city/state labels sit above radar and wind trails */}
        {tiles.length > 0 && (
          <div className="pointer-events-none absolute inset-0">
            {tiles.map((tile) => (
              <img
                key={`labels-${zoomLevel}-${tile.x}-${tile.y}`}
                src={buildTileUrl(LABELS_URL, zoomLevel, tile.x, tile.y)}
                alt=""
                draggable={false}
                className="pointer-events-none absolute left-0 top-0 h-[256px] w-[256px] max-w-none select-none"
                style={{ transform: `translate3d(${tile.left}px, ${tile.top}px, 0)` }}
              />
            ))}
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_70px_rgba(3,6,7,0.55)]" />

        {homePosition && (
          <div
            className="pointer-events-none absolute left-0 top-0 z-10"
            style={{
              transform: `translate3d(${homePosition.x}px, ${homePosition.y}px, 0)`,
            }}
          >
            <div className="relative -translate-x-1/2 -translate-y-1/2">
              <span className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-[#04b488]/35" />
              <span className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#04b488]/25" />
              <span className="relative block h-3 w-3 rounded-full border-2 border-white bg-[#04b488] shadow-[0_0_12px_3px_rgba(4,180,136,0.7)]" />
              <span className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-[#060809]/80 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/85">
                Home
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Top overlay: source pill + map controls */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 rounded-[14px] border border-white/[0.12] bg-[#060809]/80 px-2.5 py-2 backdrop-blur-xl">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#04b488]/15 text-[#6ee7c8]">
            <Radar aria-hidden="true" size={15} strokeWidth={2} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[9px] font-semibold uppercase tracking-[0.1em] text-white/55">
                {sourceLabel}
              </span>
              {frame?.isNowcast && (
                <span className="shrink-0 rounded-full border border-[#04b488]/50 bg-[#04b488]/20 px-1.5 py-px text-[8px] font-bold uppercase tracking-wide text-[#6ee7c8]">
                  NOWCAST
                </span>
              )}
            </div>
            <span className="truncate text-[13px] font-semibold leading-none tabular-nums text-white">
              {frame
                ? frame.label
                : initialLoading
                  ? 'Loading radar…'
                  : 'No radar frames'}
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-[14px] border border-white/[0.12] bg-[#060809]/80 p-1 backdrop-blur-xl">
          <IconButton
            label="Zoom in"
            onClick={() => onZoomChange((current) => current + 1)}
            disabled={zoomLevel >= MAX_ZOOM}
          >
            <Plus aria-hidden="true" size={18} strokeWidth={2.2} />
          </IconButton>
          <IconButton
            label="Zoom out"
            onClick={() => onZoomChange((current) => current - 1)}
            disabled={zoomLevel <= MIN_ZOOM}
          >
            <Minus aria-hidden="true" size={18} strokeWidth={2.2} />
          </IconButton>
          <IconButton
            label="Recenter on home location"
            onClick={onRecenter}
            disabled={!radar}
          >
            <LocateFixed aria-hidden="true" size={17} strokeWidth={2} />
          </IconButton>
          <IconButton
            label={windEnabled ? 'Hide wind streamlines' : 'Show wind streamlines'}
            onClick={() => onWindEnabledChange(!windEnabled)}
            active={windEnabled}
          >
            <Wind aria-hidden="true" size={17} strokeWidth={2} />
          </IconButton>
          <IconButton
            label="Refresh radar"
            onClick={() => onRefresh?.()}
            disabled={!onRefresh || refreshing}
          >
            <RefreshCw
              aria-hidden="true"
              size={16}
              strokeWidth={2}
              className={refreshing ? 'animate-spin' : undefined}
            />
          </IconButton>
          {expanded ? (
            <IconButton label="Close fullscreen radar" onClick={onCloseExpanded}>
              <Minimize2 aria-hidden="true" size={17} strokeWidth={2} />
            </IconButton>
          ) : (
            <IconButton label="Expand radar fullscreen" onClick={onToggleExpanded}>
              <Maximize2 aria-hidden="true" size={17} strokeWidth={2} />
            </IconButton>
          )}
        </div>
      </div>

      {sourceError && !initialLoading && (
        <div className="pointer-events-none absolute left-2 top-[58px] z-20 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full border border-amber-300/30 bg-[#060809]/80 px-2.5 py-1 text-[10px] font-medium text-amber-100/90 backdrop-blur-xl">
          <CircleAlert aria-hidden="true" size={12} strokeWidth={2} className="shrink-0" />
          <span className="truncate">{sourceError}</span>
        </div>
      )}

      {/* dBZ reflectivity scale */}
      <div className="pointer-events-none absolute bottom-[66px] left-2 z-20 rounded-[14px] border border-white/[0.12] bg-[#060809]/80 px-2.5 py-1.5 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2 text-[8px] font-semibold uppercase tracking-[0.1em] text-white/55">
          <span>Reflectivity</span>
          <span>dBZ</span>
        </div>
        <div
          className="mt-1 h-2 w-[164px] rounded-full"
          style={{ background: DBZ_GRADIENT }}
          aria-hidden="true"
        />
        <div className="relative mt-1 h-2.5 w-[164px]" aria-hidden="true">
          {DBZ_STOPS.map((value, index) => (
            <span
              key={value}
              className="absolute top-0 text-[9px] leading-none tabular-nums text-white/60"
              style={{
                left: `${((value - DBZ_MIN) / (DBZ_MAX - DBZ_MIN)) * 100}%`,
                transform:
                  index === 0
                    ? 'none'
                    : index === DBZ_STOPS.length - 1
                      ? 'translateX(-100%)'
                      : 'translateX(-50%)',
              }}
            >
              {value}
            </span>
          ))}
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-[66px] right-2 z-20 text-[8px] leading-none tracking-wide text-white/40">
        © OpenStreetMap · CARTO
      </div>

      {/* Bottom timeline control bar */}
      <div className="absolute inset-x-2 bottom-2 z-20 flex items-center gap-2 rounded-[16px] border border-white/[0.12] bg-[#060809]/85 p-1 backdrop-blur-xl">
        <button
          type="button"
          aria-label={isPlaying ? 'Pause radar animation' : 'Play radar animation'}
          aria-pressed={isPlaying}
          title={
            !canAnimate
              ? 'Radar animation needs at least two frames'
              : isPlaying
                ? 'Pause radar animation'
                : 'Play radar animation'
          }
          onClick={() => onPlayingChange(!playing)}
          disabled={!canAnimate}
          className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#04b488] text-[#04120e] transition-colors duration-fast hover:bg-[#16c79a] active:bg-[#039a75] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isPlaying ? (
            <Pause aria-hidden="true" size={18} fill="currentColor" strokeWidth={0} />
          ) : (
            <Play aria-hidden="true" size={18} fill="currentColor" strokeWidth={0} />
          )}
        </button>

        <div
          className="relative flex h-11 min-w-0 flex-1 items-center"
          data-no-swipe="true"
        >
          <input
            type="range"
            min={0}
            max={maxIndex}
            step={1}
            value={safeIndex}
            disabled={!canAnimate}
            aria-label="Radar animation timeline"
            aria-valuetext={frame ? frame.label : undefined}
            onChange={(event) => onFrameIndexChange(Number(event.target.value))}
            className="peer absolute inset-0 z-10 h-11 w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
          <div className="pointer-events-none absolute inset-x-2 top-1/2 h-5 -translate-y-1/2 rounded-sm peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-[#04b488]">
            <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/15" />
            {progressPct > 0 && (
              <div
                className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#04b488]/75"
                style={{ width: `${progressPct}%` }}
              />
            )}
            {frames.length > 0 && (
              <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center justify-between">
                {frames.map((item, index) => (
                  <span
                    key={`${item.time}-${index}`}
                    className={`rounded-full transition-all duration-150 ${
                      index === safeIndex
                        ? 'h-2.5 w-2.5 bg-[#04b488] shadow-[0_0_8px_rgba(4,180,136,0.85)]'
                        : 'h-1.5 w-1.5 bg-white/35'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <span
          className="w-[46px] shrink-0 text-right text-[11px] font-semibold leading-none tabular-nums text-white/70"
          aria-hidden="true"
        >
          {frames.length > 0 ? `${safeIndex + 1}/${frames.length}` : '—'}
        </span>
      </div>

      {initialLoading && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#060809]/40 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#060809]/85 px-4 py-2.5 text-[12px] font-semibold text-white/85">
            <Loader2 aria-hidden="true" size={16} className="animate-spin text-[#6ee7c8]" />
            Loading radar…
          </div>
        </div>
      )}

      {showUnavailable && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
          <div className="pointer-events-auto flex max-w-[280px] flex-col items-center gap-2 rounded-[16px] border border-white/[0.12] bg-[#060809]/88 px-4 py-3 text-center backdrop-blur-xl">
            <CircleAlert aria-hidden="true" size={20} className="text-amber-200" />
            <p className="text-[12px] leading-snug text-white/75">
              Radar is unavailable right now.
            </p>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[12px] border border-white/20 bg-white/[0.12] px-4 text-[12px] font-semibold text-white transition-colors duration-fast hover:bg-white/[0.2] disabled:opacity-60"
              >
                <RefreshCw
                  aria-hidden="true"
                  size={14}
                  className={refreshing ? 'animate-spin' : undefined}
                />
                Retry radar
              </button>
            )}
          </div>
        </div>
      )}

      {radar && !loading && frames.length === 0 && !sourceError && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.12] bg-[#060809]/85 px-3 py-1.5 text-[11px] font-medium text-white/75 backdrop-blur-xl">
          No radar frames available
        </div>
      )}
    </div>
  );
}

export default function RadarMap({
  radar,
  loading = false,
  onRefresh,
  refreshing = false,
  windSpeed = WIND_DEFAULT_SPEED,
  windDirectionDeg = WIND_DEFAULT_DIRECTION_DEG,
  className,
}: RadarMapProps) {
  const [center, setCenter] = useState<RadarPoint | null>(null);
  const [zoom, setZoom] = useState(FALLBACK_ZOOM);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [windEnabled, setWindEnabled] = useState(true);

  const frames = useMemo(() => radar?.frames ?? [], [radar]);
  const safeFrameIndex = frames.length > 0 ? clamp(frameIndex, 0, frames.length - 1) : 0;

  const locationKey = radar
    ? `${radar.latitude.toFixed(4)}:${radar.longitude.toFixed(4)}:${radar.defaultZoom}`
    : null;
  const lastLocationKeyRef = useRef<string | null>(null);

  // Jump to the configured home location whenever the radar target changes.
  useEffect(() => {
    if (!radar || !locationKey) return;
    if (lastLocationKeyRef.current === locationKey) return;
    lastLocationKeyRef.current = locationKey;
    setCenter({ lat: radar.latitude, lon: radar.longitude });
    setZoom(clamp(Math.round(radar.defaultZoom || FALLBACK_ZOOM), MIN_ZOOM, MAX_ZOOM));
  }, [radar, locationKey]);

  useEffect(() => {
    setFrameIndex((prev) => {
      if (frames.length === 0) return 0;
      return clamp(prev, 0, frames.length - 1);
    });
  }, [frames]);

  // Animation loop: 650ms per frame, lingering 1400ms on the most recent frame.
  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const onLastFrame = safeFrameIndex >= frames.length - 1;
    const delay = onLastFrame ? LAST_FRAME_PAUSE_MS : FRAME_MS;
    const timer = window.setTimeout(() => {
      setFrameIndex((prev) => {
        const current = clamp(prev, 0, frames.length - 1);
        return current >= frames.length - 1 ? 0 : current + 1;
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [playing, safeFrameIndex, frames.length]);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const viewCenter: RadarPoint =
    center ??
    (radar ? { lat: radar.latitude, lon: radar.longitude } : FALLBACK_CENTER);

  const handleZoomChange = (updater: (current: number) => number) => {
    setZoom((current) => clamp(updater(current), MIN_ZOOM, MAX_ZOOM));
  };

  const handleRecenter = () => {
    if (!radar) return;
    setCenter({ lat: radar.latitude, lon: radar.longitude });
    setZoom(clamp(Math.round(radar.defaultZoom || FALLBACK_ZOOM), MIN_ZOOM, MAX_ZOOM));
  };

  const viewport = (
    <RadarViewport
      radar={radar}
      frames={frames}
      frameIndex={safeFrameIndex}
      onFrameIndexChange={setFrameIndex}
      playing={playing}
      onPlayingChange={setPlaying}
      zoom={zoom}
      onZoomChange={handleZoomChange}
      center={viewCenter}
      onCenterChange={setCenter}
      onRecenter={handleRecenter}
      loading={loading}
      refreshing={refreshing}
      onRefresh={onRefresh}
      expanded={expanded}
      onToggleExpanded={() => setExpanded(true)}
      onCloseExpanded={() => setExpanded(false)}
      windSpeed={windSpeed}
      windDirectionDeg={windDirectionDeg}
      windEnabled={windEnabled}
      onWindEnabledChange={setWindEnabled}
    />
  );

  return (
    <>
      <div
        className={`relative overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#060809]/70 text-white shadow-[0_12px_32px_rgba(6,8,9,0.28)] backdrop-blur-xl ${
          className ?? ''
        }`}
      >
        {expanded ? (
          <div className="flex h-full w-full items-center justify-center px-4 text-center text-[12px] font-medium text-white/40">
            Radar expanded — tap minimize to return
          </div>
        ) : (
          viewport
        )}
      </div>

      {expanded
        ? createPortal(
            <div
              className="fixed inset-0 z-50 bg-[#060809]/70 backdrop-blur-md"
              role="presentation"
              data-no-swipe="true"
              onClick={() => setExpanded(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Expanded weather radar map"
                className="fixed inset-3 z-50 overflow-hidden rounded-[24px] border border-white/[0.14] bg-[#060809]/85 text-white shadow-[0_24px_80px_rgba(0,0,0,0.6)]"
                data-no-swipe="true"
                onClick={(event) => event.stopPropagation()}
              >
                {viewport}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
