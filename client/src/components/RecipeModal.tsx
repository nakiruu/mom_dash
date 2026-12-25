import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  ExternalLink,
  Loader2,
  Plus,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { MealieRecipeDetail } from '../../../shared/types';

interface RecipeModalProps {
  recipe: MealieRecipeDetail;
  onClose: () => void;
  onAddToMealie?: () => void;
  addingToMealie?: boolean;
  addedToMealie?: boolean;
}

export default function RecipeModal({
  recipe,
  onClose,
  onAddToMealie,
  addingToMealie = false,
  addedToMealie = false,
}: RecipeModalProps) {
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setChecked({});
    setImageFailed(false);
  }, [recipe.id, recipe.slug]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const toggleIngredient = (index: number) => {
    setChecked((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const totalTime = recipe.totalTime || recipe.performTime;
  const checkedCount = recipe.ingredients.reduce(
    (total, _ingredient, index) => total + (checked[index] ? 1 : 0),
    0,
  );
  const hasImage = Boolean(recipe.imageUrl) && !imageFailed;

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060809]/65 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="recipe-modal-title"
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-[760px] flex-col overflow-hidden rounded-[22px] border border-white/15 bg-[#060809]/90 p-6 text-white shadow-2xl backdrop-blur-xl"
      >
        <div className="mb-3 flex shrink-0 items-start justify-between gap-3">
          <h2
            id="recipe-modal-title"
            className="min-w-0 flex-1 break-words text-xl font-semibold leading-tight text-white"
          >
            {recipe.name}
          </h2>
          <button
            type="button"
            aria-label="Close recipe"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
          >
            <X aria-hidden="true" size={20} strokeWidth={2} />
          </button>
        </div>

        <div className="kiosk-scroll min-h-0 flex-1 pr-1">
          {hasImage && recipe.imageUrl ? (
            <img
              src={recipe.imageUrl}
              alt={recipe.name}
              onError={() => setImageFailed(true)}
              className="mb-3 h-[180px] w-full rounded-[12px] object-cover"
            />
          ) : recipe.imageUrl ? (
            <div
              className="mb-3 flex h-[140px] w-full items-center justify-center rounded-[12px] border border-white/12 bg-white/[0.06] text-white/55"
              aria-hidden="true"
            >
              <UtensilsCrossed size={34} strokeWidth={1.6} />
            </div>
          ) : null}

          {(recipe.prepTime || totalTime || recipe.recipeYield) && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {recipe.prepTime && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.07] px-3 py-1.5 text-xs font-semibold text-white">
                  <Clock aria-hidden="true" size={14} strokeWidth={2} />
                  Prep: {recipe.prepTime}
                </span>
              )}
              {totalTime && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.07] px-3 py-1.5 text-xs font-semibold text-white">
                  <Clock aria-hidden="true" size={14} strokeWidth={2} />
                  Total: {totalTime}
                </span>
              )}
              {recipe.recipeYield && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.07] px-3 py-1.5 text-xs font-semibold text-white">
                  <Users aria-hidden="true" size={14} strokeWidth={2} />
                  Yield: {recipe.recipeYield}
                </span>
              )}
            </div>
          )}

          {recipe.description && (
            <p className="mb-4 whitespace-pre-line text-sm leading-relaxed text-white/85">
              {recipe.description}
            </p>
          )}

          <section aria-labelledby="recipe-ingredients-heading">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h3
                id="recipe-ingredients-heading"
                className="text-[15px] font-semibold text-white"
              >
                Ingredients
              </h3>
              {recipe.ingredients.length > 0 && (
                <span className="text-xs font-semibold text-white/60" aria-live="polite">
                  {checkedCount} of {recipe.ingredients.length} checked
                </span>
              )}
            </div>
            {recipe.ingredients.length === 0 ? (
              <p className="text-sm text-white/60">
                {recipe.orgUrl
                  ? 'No structured ingredients could be extracted from this post. Tap View original recipe below to read the full recipe.'
                  : 'No ingredients listed for this recipe.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {recipe.ingredients.map((ingredient, index) => {
                  const isChecked = Boolean(checked[index]);
                  return (
                    <li key={`${ingredient.display}-${index}`}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggleIngredient(index)}
                        className="flex min-h-[44px] w-full items-center gap-3 rounded-[12px] border border-white/12 bg-white/[0.07] px-3 text-left text-white transition-colors duration-fast hover:bg-white/[0.12] active:bg-white/[0.16]"
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] border ${
                            isChecked
                              ? 'border-[#04b488] bg-[#04b488] text-white'
                              : 'border-white/35 bg-white/[0.06] text-transparent'
                          }`}
                        >
                          <Check aria-hidden="true" size={15} strokeWidth={2.5} />
                        </span>
                        <span
                          className={`min-w-0 flex-1 break-words text-sm ${
                            isChecked ? 'text-white/45 line-through' : 'text-white'
                          }`}
                        >
                          {ingredient.display}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="recipe-instructions-heading" className="mt-4">
            <h3
              id="recipe-instructions-heading"
              className="mb-1.5 text-[15px] font-semibold text-white"
            >
              Step-by-Step Instructions
            </h3>
            {recipe.instructions.length === 0 ? (
              <p className="text-sm text-white/60">
                {recipe.orgUrl
                  ? 'No step-by-step instructions could be extracted from this post. Tap View original recipe below to read the full recipe.'
                  : 'No instructions listed for this recipe.'}
              </p>
            ) : (
              <ol className="flex flex-col gap-2.5">
                {recipe.instructions.map((step, index) => (
                  <li
                    key={step.id ?? index}
                    className="flex gap-3 rounded-[12px] border border-white/12 bg-white/[0.07] p-3 text-white transition-colors duration-fast hover:bg-white/[0.12]"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#04b488]/50 bg-[#04b488]/25 text-xs font-semibold tabular-nums text-white"
                    >
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      {step.title && (
                        <p className="text-sm font-semibold text-white">{step.title}</p>
                      )}
                      <p className="whitespace-pre-line text-sm leading-relaxed text-white/85">
                        {step.text}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {recipe.orgUrl && (
            <a
              href={recipe.orgUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
            >
              <ExternalLink aria-hidden="true" size={15} strokeWidth={2} />
              View original recipe
            </a>
          )}
        </div>

        <div className="mt-4 flex shrink-0 items-stretch gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] px-4 text-[15px] font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
          >
            Close Recipe
          </button>
          {onAddToMealie && (
            <button
              type="button"
              onClick={onAddToMealie}
              disabled={addingToMealie || addedToMealie}
              className={`flex min-h-[48px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[12px] border px-4 text-[15px] font-semibold transition-colors duration-fast disabled:opacity-100 ${
                addedToMealie
                  ? 'border-[#04b488]/70 bg-[#04b488]/20 text-[#c9fbee]'
                  : 'border-transparent bg-[#04b488] text-white hover:bg-[#039c76] active:bg-[#038a69] disabled:opacity-70'
              }`}
            >
              {addingToMealie ? (
                <Loader2 aria-hidden="true" size={16} className="shrink-0 animate-spin" />
              ) : addedToMealie ? (
                <Check aria-hidden="true" size={16} strokeWidth={2.5} className="shrink-0" />
              ) : (
                <Plus aria-hidden="true" size={16} strokeWidth={2.2} className="shrink-0" />
              )}
              <span className="truncate">
                {addingToMealie ? 'Adding…' : addedToMealie ? 'Added to Mealie' : 'Add to Mealie'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
