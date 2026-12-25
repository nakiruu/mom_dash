import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import type { FilterGroupView } from '../utils/recipeFilters';

interface RecipeFilterModalProps {
  groups: FilterGroupView[];
  selectedFilterIds: string[];
  matchingCount: number;
  onToggle: (filterId: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export default function RecipeFilterModal({
  groups,
  selectedFilterIds,
  matchingCount,
  onToggle,
  onClearAll,
  onClose,
}: RecipeFilterModalProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeCount = selectedFilterIds.length;
  const selectedSet = new Set(selectedFilterIds);

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060809]/65 p-3 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="recipe-filter-modal-title"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[840px] flex-col overflow-hidden rounded-[22px] border border-white/15 bg-[#060809]/90 p-4 text-white shadow-2xl backdrop-blur-xl sm:p-5"
      >
        <div className="mb-3 flex shrink-0 items-center gap-2.5">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.10] text-[#7ff0d3]"
            aria-hidden="true"
          >
            <SlidersHorizontal size={18} strokeWidth={2} />
          </span>
          <h2
            id="recipe-filter-modal-title"
            className="min-w-0 truncate text-lg font-semibold leading-tight text-white"
          >
            Recipe Filters
          </h2>
          {activeCount > 0 && (
            <span className="inline-flex min-h-[24px] shrink-0 items-center justify-center rounded-full bg-[#04b488] px-2 text-xs font-semibold tabular-nums text-white">
              {activeCount}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClearAll}
              disabled={activeCount === 0}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-3.5 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.18] active:bg-white/[0.24] disabled:opacity-45"
            >
              Clear All
            </button>
            <button
              type="button"
              aria-label="Close filters"
              onClick={onClose}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
            >
              <X aria-hidden="true" size={20} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="kiosk-scroll min-h-0 flex-1 pr-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {groups.map((group) => (
              <section
                key={group.id}
                aria-label={group.title}
                className="min-w-0 rounded-[16px] border border-white/[0.12] bg-white/[0.05] p-3"
              >
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#7ff0d3]">
                  {group.title}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {group.options.map((option) => {
                    const isSelected = selectedSet.has(option.id);
                    const isEmpty = option.count === 0;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onToggle(option.id)}
                        className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] border px-3 text-sm font-semibold transition-colors duration-fast ${
                          isSelected
                            ? 'border-[#04b488] bg-[#04b488] text-white'
                            : isEmpty
                              ? 'border-white/10 bg-white/[0.04] text-white/50 hover:bg-white/[0.10] active:bg-white/[0.14]'
                              : 'border-white/15 bg-white/[0.08] text-white/90 hover:bg-white/[0.14] active:bg-white/[0.18]'
                        }`}
                      >
                        <span>{option.label}</span>
                        <span
                          className={`text-xs tabular-nums ${
                            isSelected ? 'text-white/80' : 'text-white/55'
                          }`}
                        >
                          ({option.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>

        <div className="mt-4 flex shrink-0 items-stretch">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-[12px] border border-transparent bg-[#04b488] px-4 text-[15px] font-semibold text-white transition-colors duration-fast hover:bg-[#039c76] active:bg-[#038a69]"
          >
            Show {matchingCount} {matchingCount === 1 ? 'Recipe' : 'Recipes'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
