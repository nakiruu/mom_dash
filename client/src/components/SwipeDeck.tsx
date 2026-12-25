import { useEffect, useRef, useState } from 'react';

interface SwipeDeckProps {
  activeIndex: number;
  onIndexChange: (index: number) => void;
  children: React.ReactNode[];
}

const AXIS_LOCK_PX = 12;
const HORIZONTAL_RATIO = 1.2;
const SNAP_RATIO = 0.18;
const FLICK_VELOCITY = 0.5;
const FLICK_MAX_MS = 300;

function isIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-no-swipe="true"]')) return true;
  if (target.closest('input[type="range"], input[type="text"], input[type="search"], input[type="password"], textarea, select')) {
    return true;
  }
  return false;
}

function isEditableFocused(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return true;
  }
  return el instanceof HTMLElement && el.isContentEditable;
}

export default function SwipeDeck({ activeIndex, onIndexChange, children }: SwipeDeckProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragPx, setDragPx] = useState(0);
  const [dragging, setDragging] = useState(false);

  const dragState = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    lastTime: number;
    axis: 'none' | 'horizontal' | 'vertical';
    width: number;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
    lastTime: 0,
    axis: 'none',
    width: 1,
  });

  const suppressClick = useRef(false);
  const activeIndexRef = useRef(activeIndex);
  const countRef = useRef(children.length);
  const onIndexChangeRef = useRef(onIndexChange);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    countRef.current = children.length;
  }, [children.length]);

  useEffect(() => {
    onIndexChangeRef.current = onIndexChange;
  }, [onIndexChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (isEditableFocused()) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const current = activeIndexRef.current;
      const next =
        e.key === 'ArrowRight'
          ? Math.min(countRef.current - 1, current + 1)
          : Math.max(0, current - 1);
      if (next !== current) {
        onIndexChangeRef.current(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (state.pointerId !== e.pointerId) return;

    const elapsed = Math.max(1, Date.now() - state.startTime);
    const dx = e.clientX - state.startX;
    const velocity = dx / elapsed;
    const recentElapsed = Math.max(1, Date.now() - state.lastTime);
    const recentDx = e.clientX - state.lastX;
    const flickVelocity = recentDx / recentElapsed;

    if (state.axis === 'horizontal') {
      const width = state.width || 1;
      const passedDistance = Math.abs(dx) > width * SNAP_RATIO;
      const passedFlick =
        Math.abs(flickVelocity) > FLICK_VELOCITY && recentElapsed <= FLICK_MAX_MS;
      const isFast = Math.abs(velocity) > FLICK_VELOCITY && elapsed <= FLICK_MAX_MS;

      let next = activeIndexRef.current;
      if (dx < 0 && (passedDistance || passedFlick || isFast)) {
        next = Math.min(countRef.current - 1, activeIndexRef.current + 1);
      } else if (dx > 0 && (passedDistance || passedFlick || isFast)) {
        next = Math.max(0, activeIndexRef.current - 1);
      }
      if (next !== activeIndexRef.current) {
        onIndexChangeRef.current(next);
      }

      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 60);
    }

    try {
      if (containerRef.current?.hasPointerCapture(e.pointerId)) {
        containerRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Pointer capture may already be released by the browser.
    }

    state.pointerId = null;
    state.axis = 'none';
    setDragPx(0);
    setDragging(false);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isIgnoredTarget(e.target)) return;

    const width = containerRef.current?.getBoundingClientRect().width ?? 1;
    const now = Date.now();
    dragState.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: now,
      lastX: e.clientX,
      lastTime: now,
      axis: 'none',
      width,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (state.pointerId !== e.pointerId) return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (state.axis === 'none') {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_PX) return;
      if (Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO) {
        state.axis = 'horizontal';
        state.startTime = Date.now();
        state.lastX = e.clientX;
        state.lastTime = Date.now();
        try {
          containerRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture failures on browsers without pointer capture support.
        }
        setDragging(true);
      } else {
        state.axis = 'vertical';
        return;
      }
    }

    if (state.axis !== 'horizontal') return;

    state.lastX = e.clientX;
    state.lastTime = Date.now();

    const width = state.width || 1;
    const atStart = activeIndexRef.current <= 0 && dx > 0;
    const atEnd = activeIndexRef.current >= countRef.current - 1 && dx < 0;
    const resistance = atStart || atEnd ? 0.3 : 1;
    const clamped = Math.max(-width, Math.min(width, dx * resistance));
    setDragPx(clamped);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragState.current.pointerId !== null) {
      finishDrag(e);
    }
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (state.pointerId !== e.pointerId) return;
    state.pointerId = null;
    state.axis = 'none';
    setDragPx(0);
    setDragging(false);
  };

  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const maxIndex = Math.max(0, children.length - 1);
  const safeIndex = Math.max(0, Math.min(maxIndex, activeIndex));
  const transform =
    dragPx === 0
      ? `translate3d(${-safeIndex * 100}%, 0, 0)`
      : `translate3d(calc(${-safeIndex * 100}% + ${dragPx}px), 0, 0)`;

  return (
    <div
      ref={containerRef}
      className="relative min-h-0 w-full flex-1 overflow-hidden"
      style={{ touchAction: 'pan-y' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={onClickCapture}
      data-swipe-deck="true"
    >
      <div
        className="flex h-full w-full"
        style={{
          transform,
          transition: dragging ? 'none' : 'transform 400ms ease-out',
          willChange: 'transform',
        }}
      >
        {children.map((child, index) => (
          <div
            key={index}
            className="h-full w-full shrink-0 overflow-hidden"
            aria-hidden={index !== safeIndex}
            {...(index !== safeIndex ? { inert: true } : {})}
          >
            {child}
          </div>
        ))}
      </div>
    </div>
  );
}
