import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig } from '../config.js';
import type {
  ImportMealieRecipeInput,
  ImportMealieRecipeResponse,
  MealieDashboardResponse,
  MealieIngredient,
  MealieInstruction,
  MealieMealPlanItem,
  MealieRecipeDetail,
  MealieRecipeSummary,
  ScheduleMealieRecipeInput,
} from '../../shared/types.js';
import { getKioskStore, updateKioskStore } from './kioskStore.js';
import { getCachedRecipePreview, previewRecipeFromUrl } from './recipeScraper.js';
import { isValidHttpUrl } from './rss.js';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function formatQuantity(quantity: number): string {
  return Number.isInteger(quantity)
    ? String(quantity)
    : String(Math.round(quantity * 100) / 100);
}

function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMealPlanRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 28);
  return { start: formatDate(start), end: formatDate(end) };
}

function isValidDateKey(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export class MealieValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MealieValidationError';
  }
}

function getWeekDate(offsetDays: number): string {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceMonday);
  const target = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offsetDays);
  return formatDate(target);
}

function tagName(value: unknown): string | undefined {
  if (typeof value === 'string') return asString(value);
  if (isObject(value)) return asString(value.name) ?? asString(value.slug);
  return undefined;
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const result: string[] = [];
  for (const value of values) {
    if (value && !result.includes(value)) result.push(value);
  }
  return result;
}

function mealieHeaders(config: AppConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${config.mealieApiToken}`,
    Accept: 'application/json',
  };
}

function mapRecipeSummary(raw: unknown): MealieRecipeSummary | null {
  if (!isObject(raw)) return null;
  const id = asString(raw.id) ?? asString(raw.slug);
  if (!id) return null;
  const slug = asString(raw.slug) ?? id;
  const name = asString(raw.name) ?? 'Untitled recipe';
  const image = asString(raw.image) ?? asString(raw.imageUrl);
  const recipeYield =
    asString(raw.recipeYield) ??
    (asNumber(raw.recipeServings) !== undefined ? String(raw.recipeServings) : undefined);

  return {
    id,
    slug,
    name,
    description: asString(raw.description) ?? '',
    imageUrl: image ? `/api/mealie/image/${encodeURIComponent(id)}` : null,
    totalTime: asString(raw.totalTime),
    prepTime: asString(raw.prepTime),
    performTime: asString(raw.performTime),
    recipeYield,
    tags: uniqueStrings(asArray(raw.tags).map(tagName)),
    categories: uniqueStrings(
      [...asArray(raw.recipeCategory), ...asArray(raw.categories)].map(tagName),
    ),
  };
}

function mapIngredient(raw: unknown): MealieIngredient | null {
  if (typeof raw === 'string') {
    const display = asString(raw);
    return display ? { display } : null;
  }
  if (!isObject(raw)) return null;

  const quantity = asNumber(raw.quantity);
  const unitObj = isObject(raw.unit) ? raw.unit : undefined;
  const foodObj = isObject(raw.food) ? raw.food : undefined;
  const unit =
    asString(raw.unit) ??
    (unitObj ? asString(unitObj.abbreviation) ?? asString(unitObj.name) : undefined);
  const food = asString(raw.food) ?? (foodObj ? asString(foodObj.name) : undefined);
  const note = asString(raw.note);

  let display = asString(raw.display) ?? asString(raw.originalText);
  if (!display) {
    const parts: string[] = [];
    if (quantity !== undefined) parts.push(formatQuantity(quantity));
    if (unit) parts.push(unit);
    if (food) parts.push(food);
    if (note && food) parts.push(`(${note})`);
    if (parts.length === 0) display = note ?? 'Ingredient';
    else display = parts.join(' ');
  }

  return { display, note, quantity, unit, food };
}

function mapInstruction(raw: unknown): MealieInstruction | null {
  if (typeof raw === 'string') {
    const text = asString(raw);
    return text ? { text } : null;
  }
  if (!isObject(raw)) return null;
  const text = asString(raw.text) ?? asString(raw.summary) ?? asString(raw.title);
  if (!text) return null;
  const id = asString(raw.id);
  const title = asString(raw.title);
  return { id, title, text };
}

function mapRecipeDetail(raw: unknown): MealieRecipeDetail | null {
  const summary = mapRecipeSummary(raw);
  if (!summary || !isObject(raw)) return null;

  const ingredients = [
    ...asArray(raw.recipeIngredient),
    ...(raw.recipeIngredient === undefined ? asArray(raw.ingredients) : []),
  ]
    .map(mapIngredient)
    .filter((item): item is MealieIngredient => item !== null);

  const instructions = [
    ...asArray(raw.instructions),
    ...(raw.instructions === undefined ? asArray(raw.recipeInstructions) : []),
  ]
    .map(mapInstruction)
    .filter((item): item is MealieInstruction => item !== null);

  const orgUrl =
    asString(raw.orgURL) ?? asString(raw.orgUrl) ?? asString(raw.recipeUrl) ?? undefined;

  return {
    ...summary,
    ingredients,
    instructions,
    orgUrl,
  };
}

function mapMealPlanItem(raw: unknown): MealieMealPlanItem | null {
  if (!isObject(raw)) return null;
  const date = asString(raw.date);
  if (!date) return null;
  const recipe = isObject(raw.recipe) ? raw.recipe : undefined;
  const recipeId = asString(raw.recipeId) ?? (recipe ? asString(recipe.id) : undefined);
  const recipeSlug = asString(raw.recipeSlug) ?? (recipe ? asString(recipe.slug) : undefined);
  const recipeName = asString(raw.recipeName) ?? (recipe ? asString(recipe.name) : undefined);
  const id =
    asString(raw.id) ??
    `${date}-${asString(raw.entryType) ?? 'meal'}-${recipeId ?? recipeName ?? 'item'}`;
  const hasImage = recipe ? Boolean(asString(recipe.image)) : Boolean(recipeId);
  const imageUrl = hasImage && recipeId ? `/api/mealie/image/${encodeURIComponent(recipeId)}` : null;

  return {
    id,
    date,
    entryType: asString(raw.entryType) ?? 'dinner',
    title: asString(raw.title) ?? recipeName ?? 'Meal',
    recipeId,
    recipeSlug,
    recipeName,
    imageUrl,
  };
}

function toRecipeSummary(detail: MealieRecipeDetail): MealieRecipeSummary {
  return {
    id: detail.id,
    slug: detail.slug,
    name: detail.name,
    description: detail.description,
    imageUrl: detail.imageUrl,
    totalTime: detail.totalTime,
    prepTime: detail.prepTime,
    performTime: detail.performTime,
    recipeYield: detail.recipeYield,
    tags: detail.tags,
    categories: detail.categories,
  };
}

const DEMO_RECIPES: MealieRecipeDetail[] = [
  {
    id: 'demo-creamy-garlic-chicken',
    slug: 'creamy-garlic-chicken',
    name: 'Creamy Garlic Chicken',
    description:
      'Pan-seared chicken breasts in a rich parmesan garlic cream sauce, ready in half an hour.',
    imageUrl: null,
    totalTime: '30 min',
    prepTime: '10 min',
    performTime: '20 min',
    recipeYield: '4 servings',
    tags: ['Weeknight', 'One Pan'],
    categories: ['Dinner'],
    orgUrl: undefined,
    ingredients: [
      { display: '4 boneless, skinless chicken breasts', quantity: 4, food: 'chicken breasts' },
      { display: '1 tbsp olive oil', quantity: 1, unit: 'tbsp', food: 'olive oil' },
      { display: '4 cloves garlic, minced', quantity: 4, unit: 'cloves', food: 'garlic' },
      { display: '1 cup heavy cream', quantity: 1, unit: 'cup', food: 'heavy cream' },
      { display: '1/2 cup grated parmesan cheese', quantity: 0.5, unit: 'cup', food: 'parmesan cheese' },
      { display: '1 tsp Italian seasoning', quantity: 1, unit: 'tsp', food: 'Italian seasoning' },
      { display: 'Salt and pepper to taste', food: 'salt and pepper' },
      { display: '2 tbsp fresh parsley, chopped', quantity: 2, unit: 'tbsp', food: 'fresh parsley' },
    ],
    instructions: [
      {
        id: 'demo-garlic-chicken-1',
        title: 'Season the chicken',
        text: 'Pat the chicken dry and season both sides generously with salt, pepper, and Italian seasoning.',
      },
      {
        id: 'demo-garlic-chicken-2',
        title: 'Sear the chicken',
        text: 'Heat olive oil in a large skillet over medium-high heat. Sear the chicken for 5-6 minutes per side until golden and cooked through (165°F). Transfer to a plate.',
      },
      {
        id: 'demo-garlic-chicken-3',
        title: 'Make the garlic cream sauce',
        text: 'Lower the heat to medium. Add the garlic to the same pan and cook for 30 seconds until fragrant. Pour in the cream and simmer for 2-3 minutes.',
      },
      {
        id: 'demo-garlic-chicken-4',
        title: 'Add parmesan',
        text: 'Stir in the parmesan cheese until melted and smooth. Taste and adjust salt and pepper.',
      },
      {
        id: 'demo-garlic-chicken-5',
        title: 'Finish and serve',
        text: 'Return the chicken and any juices to the skillet, spoon sauce over the top, and simmer for 2 minutes. Garnish with parsley and serve.',
      },
    ],
  },
  {
    id: 'demo-sheet-pan-veggie-tacos',
    slug: 'sheet-pan-veggie-tacos',
    name: 'Sheet-Pan Veggie Tacos',
    description:
      'Roasted peppers, onions, and black beans piled into warm tortillas with lime crema.',
    imageUrl: null,
    totalTime: '25 min',
    prepTime: '10 min',
    performTime: '15 min',
    recipeYield: '4 servings',
    tags: ['Vegetarian', 'Quick'],
    categories: ['Dinner'],
    ingredients: [
      { display: '2 bell peppers, sliced', quantity: 2, food: 'bell peppers' },
      { display: '1 red onion, sliced', quantity: 1, food: 'red onion' },
      { display: '8 oz mushrooms, quartered', quantity: 8, unit: 'oz', food: 'mushrooms' },
      { display: '2 tbsp olive oil', quantity: 2, unit: 'tbsp', food: 'olive oil' },
      { display: '1 packet taco seasoning', quantity: 1, unit: 'packet', food: 'taco seasoning' },
      { display: '1 can black beans, drained and rinsed', quantity: 1, unit: 'can', food: 'black beans' },
      { display: '8 small flour tortillas', quantity: 8, food: 'flour tortillas' },
      { display: '1/2 cup sour cream', quantity: 0.5, unit: 'cup', food: 'sour cream' },
      { display: '1 lime, juiced', quantity: 1, food: 'lime' },
    ],
    instructions: [
      {
        id: 'demo-veggie-tacos-1',
        title: 'Heat the oven',
        text: 'Preheat the oven to 425°F and line a large sheet pan with parchment paper.',
      },
      {
        id: 'demo-veggie-tacos-2',
        title: 'Toss the vegetables',
        text: 'Toss the peppers, onion, and mushrooms with olive oil and taco seasoning until evenly coated. Spread in a single layer.',
      },
      {
        id: 'demo-veggie-tacos-3',
        title: 'Roast',
        text: 'Roast for 12-15 minutes, stirring once halfway, until tender and lightly charred. Add the black beans during the last 3 minutes to warm through.',
      },
      {
        id: 'demo-veggie-tacos-4',
        title: 'Make lime crema',
        text: 'Stir the lime juice into the sour cream with a pinch of salt.',
      },
      {
        id: 'demo-veggie-tacos-5',
        title: 'Assemble tacos',
        text: 'Warm the tortillas in a dry skillet. Fill with the roasted vegetables and beans, drizzle with lime crema, and serve.',
      },
    ],
  },
  {
    id: 'demo-one-pot-lemon-pasta',
    slug: 'one-pot-lemon-pasta',
    name: 'One-Pot Lemon Pasta',
    description:
      'Linguine cooked right in a bright lemon broth with spinach and a hint of parmesan.',
    imageUrl: null,
    totalTime: '20 min',
    prepTime: '5 min',
    performTime: '15 min',
    recipeYield: '4 servings',
    tags: ['Quick', 'Family Favorite'],
    categories: ['Dinner'],
    ingredients: [
      { display: '12 oz linguine', quantity: 12, unit: 'oz', food: 'linguine' },
      { display: '4 cups vegetable broth', quantity: 4, unit: 'cups', food: 'vegetable broth' },
      { display: '3 cloves garlic, thinly sliced', quantity: 3, unit: 'cloves', food: 'garlic' },
      { display: '1 lemon, zested and juiced', quantity: 1, food: 'lemon' },
      { display: '2 tbsp butter', quantity: 2, unit: 'tbsp', food: 'butter' },
      { display: '1/2 cup grated parmesan cheese', quantity: 0.5, unit: 'cup', food: 'parmesan cheese' },
      { display: '3 cups fresh baby spinach', quantity: 3, unit: 'cups', food: 'baby spinach' },
      { display: 'Salt, pepper, and red pepper flakes', food: 'salt, pepper, and red pepper flakes' },
    ],
    instructions: [
      {
        id: 'demo-lemon-pasta-1',
        text: 'Combine the linguine, vegetable broth, garlic, and a pinch of salt in a large pot or deep skillet. Bring to a boil over medium-high heat.',
      },
      {
        id: 'demo-lemon-pasta-2',
        text: 'Simmer for 9-11 minutes, stirring often, until the pasta is al dente and most of the broth is absorbed.',
      },
      {
        id: 'demo-lemon-pasta-3',
        text: 'Reduce heat to low and stir in the butter, parmesan, lemon zest, and lemon juice.',
      },
      {
        id: 'demo-lemon-pasta-4',
        text: 'Fold in the baby spinach until wilted, about 1-2 minutes. Season with salt, pepper, and red pepper flakes.',
      },
      {
        id: 'demo-lemon-pasta-5',
        text: 'Serve immediately with extra parmesan and a squeeze of lemon.',
      },
    ],
  },
  {
    id: 'demo-blueberry-oat-pancakes',
    slug: 'blueberry-oat-pancakes',
    name: 'Blueberry Oat Pancakes',
    description:
      'Fluffy blender oat pancakes dotted with juicy blueberries and finished with maple syrup.',
    imageUrl: null,
    totalTime: '25 min',
    prepTime: '10 min',
    performTime: '15 min',
    recipeYield: '4 servings',
    tags: ['Breakfast', 'Kid Friendly'],
    categories: ['Breakfast'],
    ingredients: [
      { display: '1 1/2 cups rolled oats', quantity: 1.5, unit: 'cups', food: 'rolled oats' },
      { display: '1 cup milk', quantity: 1, unit: 'cup', food: 'milk' },
      { display: '2 eggs', quantity: 2, food: 'eggs' },
      { display: '1 banana', quantity: 1, food: 'banana' },
      { display: '1 tsp baking powder', quantity: 1, unit: 'tsp', food: 'baking powder' },
      { display: '1 tsp vanilla extract', quantity: 1, unit: 'tsp', food: 'vanilla extract' },
      { display: '1 cup fresh or frozen blueberries', quantity: 1, unit: 'cup', food: 'blueberries' },
      { display: 'Maple syrup for serving', food: 'maple syrup' },
    ],
    instructions: [
      {
        id: 'demo-oat-pancakes-1',
        text: 'Add the oats, milk, eggs, banana, baking powder, and vanilla to a blender. Blend until smooth, about 30 seconds.',
      },
      {
        id: 'demo-oat-pancakes-2',
        text: 'Let the batter rest for 5 minutes so the oats hydrate thoroughly.',
      },
      {
        id: 'demo-oat-pancakes-3',
        text: 'Heat a lightly greased nonstick skillet or griddle over medium heat. Pour 1/4 cup of batter per pancake and scatter blueberries on top.',
      },
      {
        id: 'demo-oat-pancakes-4',
        text: 'Cook until bubbles form on the surface, about 2-3 minutes, then flip and cook another 1-2 minutes until golden.',
      },
      {
        id: 'demo-oat-pancakes-5',
        text: 'Keep warm in a low oven and serve with maple syrup and extra blueberries.',
      },
    ],
  },
  {
    id: 'demo-slow-cooker-beef-chili',
    slug: 'slow-cooker-beef-chili',
    name: 'Slow-Cooker Beef Chili',
    description:
      'Hearty ground beef chili with beans, tomatoes, and warm spices that simmers all day.',
    imageUrl: null,
    totalTime: '4 hr 15 min',
    prepTime: '15 min',
    performTime: '4 hr',
    recipeYield: '8 servings',
    tags: ['Slow Cooker', 'Comfort Food'],
    categories: ['Dinner'],
    ingredients: [
      { display: '2 lb ground beef', quantity: 2, unit: 'lb', food: 'ground beef' },
      { display: '1 large onion, diced', quantity: 1, food: 'onion' },
      { display: '1 bell pepper, diced', quantity: 1, food: 'bell pepper' },
      { display: '2 cans diced tomatoes', quantity: 2, unit: 'cans', food: 'diced tomatoes' },
      { display: '2 cans kidney beans, drained', quantity: 2, unit: 'cans', food: 'kidney beans' },
      { display: '1 can tomato paste', quantity: 1, unit: 'can', food: 'tomato paste' },
      { display: '2 tbsp chili powder', quantity: 2, unit: 'tbsp', food: 'chili powder' },
      { display: '1 tsp ground cumin', quantity: 1, unit: 'tsp', food: 'ground cumin' },
      { display: '1 tsp smoked paprika', quantity: 1, unit: 'tsp', food: 'smoked paprika' },
      { display: 'Shredded cheddar and sour cream for topping', food: 'cheddar and sour cream' },
    ],
    instructions: [
      {
        id: 'demo-beef-chili-1',
        text: 'Brown the ground beef in a large skillet over medium-high heat, breaking it apart, then drain excess fat.',
      },
      {
        id: 'demo-beef-chili-2',
        text: 'Add the beef, onion, bell pepper, tomatoes, kidney beans, tomato paste, and spices to the slow cooker. Stir to combine.',
      },
      {
        id: 'demo-beef-chili-3',
        text: 'Cover and cook on high for 4 hours or on low for 6-8 hours.',
      },
      {
        id: 'demo-beef-chili-4',
        text: 'Uncover, stir, and season with salt and pepper. Serve topped with cheddar and sour cream.',
      },
    ],
  },
  {
    id: 'demo-roasted-tomato-basil-soup',
    slug: 'roasted-tomato-basil-soup',
    name: 'Roasted Tomato Basil Soup',
    description:
      'Oven-roasted tomatoes blended with fresh basil and a splash of cream for a cozy soup.',
    imageUrl: null,
    totalTime: '50 min',
    prepTime: '15 min',
    performTime: '35 min',
    recipeYield: '6 servings',
    tags: ['Soup', 'Vegetarian'],
    categories: ['Lunch', 'Dinner'],
    ingredients: [
      { display: '3 lb ripe tomatoes, halved', quantity: 3, unit: 'lb', food: 'tomatoes' },
      { display: '1 onion, quartered', quantity: 1, food: 'onion' },
      { display: '4 cloves garlic', quantity: 4, unit: 'cloves', food: 'garlic' },
      { display: '3 tbsp olive oil', quantity: 3, unit: 'tbsp', food: 'olive oil' },
      { display: '1/2 cup fresh basil leaves', quantity: 0.5, unit: 'cup', food: 'fresh basil' },
      { display: '3 cups vegetable broth', quantity: 3, unit: 'cups', food: 'vegetable broth' },
      { display: '1/4 cup heavy cream', quantity: 0.25, unit: 'cup', food: 'heavy cream' },
      { display: 'Salt and pepper to taste', food: 'salt and pepper' },
    ],
    instructions: [
      {
        id: 'demo-tomato-soup-1',
        text: 'Preheat the oven to 400°F. Toss the tomatoes, onion, and garlic with olive oil, salt, and pepper on a sheet pan.',
      },
      {
        id: 'demo-tomato-soup-2',
        text: 'Roast for 30-35 minutes until the tomatoes are tender and slightly caramelized.',
      },
      {
        id: 'demo-tomato-soup-3',
        text: 'Transfer the roasted vegetables and any juices to a large pot. Add the vegetable broth and fresh basil.',
      },
      {
        id: 'demo-tomato-soup-4',
        text: 'Simmer for 10 minutes, then blend until smooth with an immersion blender.',
      },
      {
        id: 'demo-tomato-soup-5',
        text: 'Stir in the heavy cream, taste, and adjust salt and pepper. Serve warm with crusty bread.',
      },
    ],
  },
];

function matchesRecipeSearch(recipe: MealieRecipeDetail, query: string): boolean {
  const haystack = [
    recipe.name,
    recipe.description,
    ...recipe.tags,
    ...recipe.categories,
    ...recipe.ingredients.map((ingredient) => ingredient.display),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

function toFilteredSummaries(
  recipes: MealieRecipeDetail[],
  search?: string,
): MealieRecipeSummary[] {
  const query = search?.trim().toLowerCase();
  return recipes
    .filter((recipe) => !query || matchesRecipeSearch(recipe, query))
    .map(toRecipeSummary);
}

function mergeRecipeSummaries(
  base: MealieRecipeSummary[],
  local: MealieRecipeSummary[],
): MealieRecipeSummary[] {
  const merged: MealieRecipeSummary[] = [];
  const seen = new Set<string>();
  for (const recipe of [...base, ...local]) {
    const keys = [recipe.id.toLowerCase(), recipe.slug.toLowerCase()];
    if (keys.some((key) => seen.has(key))) continue;
    for (const key of keys) seen.add(key);
    merged.push(recipe);
  }
  return merged;
}

function demoSummaries(search?: string): MealieRecipeSummary[] {
  const store = getKioskStore();
  return mergeRecipeSummaries(
    toFilteredSummaries(DEMO_RECIPES, search),
    toFilteredSummaries(store.localRecipes ?? [], search),
  );
}

function findLocalRecipe(lookup: string): MealieRecipeDetail | null {
  const normalized = lookup.trim().toLowerCase();
  if (!normalized) return null;
  const store = getKioskStore();
  const local = (store.localRecipes ?? []).find(
    (recipe) =>
      recipe.id.toLowerCase() === normalized || recipe.slug.toLowerCase() === normalized,
  );
  return local ? structuredClone(local) : null;
}

function demoMealPlan(): MealieMealPlanItem[] {
  return [
    {
      id: 'demo-meal-1',
      date: getWeekDate(0),
      entryType: 'dinner',
      title: 'Creamy Garlic Chicken',
      recipeId: 'demo-creamy-garlic-chicken',
      recipeSlug: 'creamy-garlic-chicken',
      recipeName: 'Creamy Garlic Chicken',
      imageUrl: null,
    },
    {
      id: 'demo-meal-2',
      date: getWeekDate(1),
      entryType: 'lunch',
      title: 'Roasted Tomato Basil Soup',
      recipeId: 'demo-roasted-tomato-basil-soup',
      recipeSlug: 'roasted-tomato-basil-soup',
      recipeName: 'Roasted Tomato Basil Soup',
      imageUrl: null,
    },
    {
      id: 'demo-meal-3',
      date: getWeekDate(2),
      entryType: 'dinner',
      title: 'Sheet-Pan Veggie Tacos',
      recipeId: 'demo-sheet-pan-veggie-tacos',
      recipeSlug: 'sheet-pan-veggie-tacos',
      recipeName: 'Sheet-Pan Veggie Tacos',
      imageUrl: null,
    },
    {
      id: 'demo-meal-4',
      date: getWeekDate(4),
      entryType: 'dinner',
      title: 'One-Pot Lemon Pasta',
      recipeId: 'demo-one-pot-lemon-pasta',
      recipeSlug: 'one-pot-lemon-pasta',
      recipeName: 'One-Pot Lemon Pasta',
      imageUrl: null,
    },
  ];
}

function mergeMealPlanItems(
  base: MealieMealPlanItem[],
  local: MealieMealPlanItem[],
  deletedEventIds: string[],
): MealieMealPlanItem[] {
  const deleted = new Set(deletedEventIds);
  const byId = new Map<string, MealieMealPlanItem>();
  for (const item of base) byId.set(item.id, item);
  for (const item of local) byId.set(item.id, item);
  return Array.from(byId.values())
    .filter((item) => !deleted.has(`mealie-${item.id}`))
    .sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) return byDate;
      const byType = a.entryType.localeCompare(b.entryType);
      if (byType !== 0) return byType;
      return a.id.localeCompare(b.id);
    });
}

function upsertLocalMealPlan(item: MealieMealPlanItem): void {
  updateKioskStore((store) => {
    const index = store.localMealPlans.findIndex((entry) => entry.id === item.id);
    if (index >= 0) store.localMealPlans[index] = item;
    else store.localMealPlans.push(item);
  });
}

function demoDashboard(config: AppConfig, search?: string, error?: string): MealieDashboardResponse {
  const store = getKioskStore();
  return {
    configured: Boolean(config.mealieUrl && config.mealieApiToken),
    demoMode: true,
    mealieUrl: config.mealieUrl ? normalizeBaseUrl(config.mealieUrl) : null,
    mealPlan: mergeMealPlanItems(demoMealPlan(), store.localMealPlans, store.deletedEventIds),
    recipes: demoSummaries(search),
    ...(error ? { error } : {}),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return 'Request to Mealie timed out';
    }
    return error.message;
  }
  return 'Failed to reach Mealie';
}

async function fetchRecipes(
  baseUrl: string,
  config: AppConfig,
  search?: string,
): Promise<MealieRecipeSummary[]> {
  const params = new URLSearchParams({ page: '1', perPage: '24' });
  const query = search?.trim();
  if (query) params.set('search', query);

  const response = await fetch(`${baseUrl}/api/recipes?${params.toString()}`, {
    headers: mealieHeaders(config),
    signal: AbortSignal.timeout(config.mealieTimeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Mealie recipes request failed with HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  const items = Array.isArray(payload)
    ? payload
    : isObject(payload)
      ? asArray(payload.items)
      : [];
  return items
    .map(mapRecipeSummary)
    .filter((recipe): recipe is MealieRecipeSummary => recipe !== null);
}

async function fetchMealPlan(baseUrl: string, config: AppConfig): Promise<MealieMealPlanItem[]> {
  const range = getMealPlanRange();
  const params = new URLSearchParams({
    start_date: range.start,
    end_date: range.end,
    perPage: '100',
  });

  const response = await fetch(`${baseUrl}/api/households/mealplans?${params.toString()}`, {
    headers: mealieHeaders(config),
    signal: AbortSignal.timeout(config.mealieTimeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Mealie meal plan request failed with HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  const items = Array.isArray(payload)
    ? payload
    : isObject(payload)
      ? asArray(payload.items)
      : [];
  return items
    .map(mapMealPlanItem)
    .filter((item): item is MealieMealPlanItem => item !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function getMealieDashboard(
  config: AppConfig,
  search?: string,
): Promise<MealieDashboardResponse> {
  if (!config.mealieUrl || !config.mealieApiToken) {
    return demoDashboard(config, search);
  }

  const baseUrl = normalizeBaseUrl(config.mealieUrl);
  const store = getKioskStore();

  let recipes: MealieRecipeSummary[];
  try {
    const remoteRecipes = await fetchRecipes(baseUrl, config, search);
    recipes = mergeRecipeSummaries(
      remoteRecipes,
      toFilteredSummaries(store.localRecipes ?? [], search),
    );
  } catch (error) {
    return demoDashboard(config, search, errorMessage(error));
  }

  let mealPlan: MealieMealPlanItem[] = [];
  let warning: string | undefined;
  try {
    mealPlan = await fetchMealPlan(baseUrl, config);
  } catch (error) {
    warning = errorMessage(error);
  }

  mealPlan = mergeMealPlanItems(mealPlan, store.localMealPlans, store.deletedEventIds);

  return {
    configured: true,
    demoMode: false,
    mealieUrl: baseUrl,
    mealPlan,
    recipes,
    ...(warning ? { error: warning } : {}),
  };
}

export async function getMealPlanItemsForCalendar(
  config: AppConfig,
): Promise<MealieMealPlanItem[]> {
  const store = getKioskStore();
  const configured = Boolean(config.mealieUrl && config.mealieApiToken);
  let base: MealieMealPlanItem[] = [];
  if (configured) {
    try {
      base = await fetchMealPlan(normalizeBaseUrl(config.mealieUrl), config);
    } catch {
      base = [];
    }
  } else {
    base = demoMealPlan();
  }
  return mergeMealPlanItems(base, store.localMealPlans, store.deletedEventIds);
}

function normalizeScheduledItem(
  item: MealieMealPlanItem,
  fallback: {
    date: string;
    entryType: string;
    recipeName: string;
    recipeId?: string;
    recipeSlug?: string;
    imageUrl?: string | null;
  },
): MealieMealPlanItem {
  return {
    id: item.id,
    date: item.date || fallback.date,
    entryType: item.entryType || fallback.entryType,
    title: item.title || fallback.recipeName,
    recipeId: item.recipeId ?? fallback.recipeId,
    recipeSlug: item.recipeSlug ?? fallback.recipeSlug,
    recipeName: item.recipeName ?? fallback.recipeName,
    imageUrl: item.imageUrl ?? fallback.imageUrl ?? null,
  };
}

export async function scheduleMealieMealPlan(
  config: AppConfig,
  input: ScheduleMealieRecipeInput,
): Promise<MealieMealPlanItem> {
  const date = typeof input?.date === 'string' ? input.date.trim() : '';
  if (!isValidDateKey(date)) {
    throw new MealieValidationError('date must be a valid YYYY-MM-DD date');
  }
  const entryType =
    typeof input?.entryType === 'string' ? input.entryType.trim().toLowerCase() : '';
  if (!['breakfast', 'lunch', 'dinner', 'snack'].includes(entryType)) {
    throw new MealieValidationError('entryType must be breakfast, lunch, dinner, or snack');
  }
  const recipeName = typeof input?.recipeName === 'string' ? input.recipeName.trim() : '';
  if (!recipeName) {
    throw new MealieValidationError('recipeName is required');
  }
  const recipeId =
    typeof input.recipeId === 'string' && input.recipeId.trim() !== ''
      ? input.recipeId.trim()
      : undefined;
  const recipeSlug =
    typeof input.recipeSlug === 'string' && input.recipeSlug.trim() !== ''
      ? input.recipeSlug.trim()
      : undefined;
  const imageUrl = input.imageUrl ?? null;
  const fallback = { date, entryType, recipeName, recipeId, recipeSlug, imageUrl };

  const configured = Boolean(config.mealieUrl && config.mealieApiToken);
  if (configured) {
    try {
      const baseUrl = normalizeBaseUrl(config.mealieUrl);
      const response = await fetch(`${baseUrl}/api/households/mealplans`, {
        method: 'POST',
        headers: {
          ...mealieHeaders(config),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          date,
          entryType,
          title: recipeName,
          recipeId: recipeId ?? null,
        }),
        signal: AbortSignal.timeout(config.mealieTimeoutMs),
      });
      if (response.ok) {
        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const mapped = mapMealPlanItem(payload);
        if (mapped) return normalizeScheduledItem(mapped, fallback);
        const rawId = isObject(payload) ? asString(payload.id) : undefined;
        if (rawId) {
          return normalizeScheduledItem(
            {
              id: rawId,
              date,
              entryType,
              title: recipeName,
            },
            fallback,
          );
        }
      }
    } catch {
      // Fall through to the local kiosk store when Mealie is unreachable.
    }
  }

  const item: MealieMealPlanItem = {
    id: `local-meal-${randomUUID()}`,
    date,
    entryType,
    title: recipeName,
    recipeId,
    recipeSlug,
    recipeName,
    imageUrl,
  };
  upsertLocalMealPlan(item);
  return item;
}

async function updateRemoteMealPlanDate(
  baseUrl: string,
  config: AppConfig,
  existing: MealieMealPlanItem,
  newDate: string,
): Promise<MealieMealPlanItem | null> {
  const body = JSON.stringify({
    date: newDate,
    entryType: existing.entryType,
    title: existing.title,
    recipeId: existing.recipeId ?? null,
  });
  const url = `${baseUrl}/api/households/mealplans/${encodeURIComponent(existing.id)}`;
  for (const method of ['PUT', 'PATCH']) {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          ...mealieHeaders(config),
          'Content-Type': 'application/json',
        },
        body,
        signal: AbortSignal.timeout(config.mealieTimeoutMs),
      });
      if (response.ok) {
        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const mapped = mapMealPlanItem(payload);
        if (mapped) return { ...mapped, date: mapped.date || newDate };
        return { ...existing, date: newDate };
      }
      if (response.status !== 404 && response.status !== 405) return null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function moveMealieMealPlan(
  config: AppConfig,
  planId: string,
  newDate: string,
): Promise<MealieMealPlanItem | null> {
  const id = typeof planId === 'string' ? planId.trim() : '';
  if (!id) return null;
  const date = typeof newDate === 'string' ? newDate.trim() : '';
  if (!isValidDateKey(date)) {
    throw new MealieValidationError('date must be a valid YYYY-MM-DD date');
  }

  const store = getKioskStore();
  const localExisting = store.localMealPlans.find((item) => item.id === id);
  if (localExisting) {
    const updated: MealieMealPlanItem = { ...localExisting, date };
    upsertLocalMealPlan(updated);
    return updated;
  }

  const items = await getMealPlanItemsForCalendar(config);
  const existing = items.find((item) => item.id === id);
  if (!existing) return null;

  const configured = Boolean(config.mealieUrl && config.mealieApiToken);
  const isDemoOrLocal = id.startsWith('demo-') || id.startsWith('local-meal-');
  if (configured && !isDemoOrLocal) {
    const updated = await updateRemoteMealPlanDate(
      normalizeBaseUrl(config.mealieUrl),
      config,
      existing,
      date,
    );
    if (updated) return updated;
  }

  const override: MealieMealPlanItem = { ...existing, date };
  upsertLocalMealPlan(override);
  return override;
}

export async function deleteMealieMealPlan(
  config: AppConfig,
  planId: string,
): Promise<boolean> {
  const id = typeof planId === 'string' ? planId.trim() : '';
  if (!id) return false;

  const store = getKioskStore();
  const hadLocal = store.localMealPlans.some((item) => item.id === id);
  if (hadLocal) {
    updateKioskStore((data) => {
      data.localMealPlans = data.localMealPlans.filter((item) => item.id !== id);
    });
  }

  let exists = hadLocal;
  if (!exists) {
    try {
      const items = await getMealPlanItemsForCalendar(config);
      exists = items.some((item) => item.id === id);
    } catch {
      exists = false;
    }
  }

  const configured = Boolean(config.mealieUrl && config.mealieApiToken);
  const isDemoOrLocal = id.startsWith('demo-') || id.startsWith('local-meal-');
  let remoteDeleted = false;
  if (configured && !isDemoOrLocal) {
    try {
      const baseUrl = normalizeBaseUrl(config.mealieUrl);
      const response = await fetch(
        `${baseUrl}/api/households/mealplans/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: mealieHeaders(config),
          signal: AbortSignal.timeout(config.mealieTimeoutMs),
        },
      );
      if (response.ok) remoteDeleted = true;
    } catch {
      // Fall through to hiding via deletedEventIds.
    }
  }

  if (!hadLocal && !exists && !remoteDeleted) return false;

  updateKioskStore((data) => {
    const marker = `mealie-${id}`;
    if (!data.deletedEventIds.includes(marker)) data.deletedEventIds.push(marker);
  });
  return true;
}

export async function getMealieRecipeDetail(
  config: AppConfig,
  slugOrId: string,
): Promise<MealieRecipeDetail | null> {
  const lookup = slugOrId.trim();
  if (!lookup) return null;

  if (!config.mealieUrl || !config.mealieApiToken) {
    const local = findLocalRecipe(lookup);
    if (local) return local;
    const normalized = lookup.toLowerCase();
    const demo = DEMO_RECIPES.find(
      (recipe) =>
        recipe.id.toLowerCase() === normalized || recipe.slug.toLowerCase() === normalized,
    );
    return demo ? structuredClone(demo) : null;
  }

  const baseUrl = normalizeBaseUrl(config.mealieUrl);
  try {
    const response = await fetch(`${baseUrl}/api/recipes/${encodeURIComponent(lookup)}`, {
      headers: mealieHeaders(config),
      signal: AbortSignal.timeout(config.mealieTimeoutMs),
    });
    if (!response.ok) return findLocalRecipe(lookup);
    const payload: unknown = await response.json();
    return mapRecipeDetail(payload) ?? findLocalRecipe(lookup);
  } catch {
    return findLocalRecipe(lookup);
  }
}

function deriveTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1] ?? '';
    let decoded = last;
    try {
      decoded = decodeURIComponent(last);
    } catch {
      decoded = last;
    }
    const cleaned = decoded
      .replace(/\.(html?|php|aspx?)$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) {
      return cleaned.replace(/\b[a-z]/g, (char) => char.toUpperCase()).slice(0, 120);
    }
    const host = parsed.hostname.replace(/^www\./i, '');
    return host || 'Imported Recipe';
  } catch {
    return 'Imported Recipe';
  }
}

function slugifyRecipe(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function normalizeImportMetadata(input: ImportMealieRecipeInput, url: string) {
  const title = asString(input.title) ?? deriveTitleFromUrl(url);
  const summary = asString(input.summary) ?? '';
  const imageUrl = asString(input.imageUrl) ?? null;
  const categories = uniqueStrings(asArray(input.categories).map((value) => asString(value)));
  const sourceName = asString(input.sourceName);
  return {
    title,
    summary,
    imageUrl,
    categories,
    tags: sourceName ? [sourceName] : [],
  };
}

function buildLocalRecipe(
  input: ImportMealieRecipeInput,
  url: string,
  preview?: MealieRecipeDetail | null,
): MealieRecipeDetail {
  const metadata = normalizeImportMetadata(input, url);
  const store = getKioskStore();
  const baseSlug = slugifyRecipe(metadata.title) || 'imported-recipe';
  const existing = (store.localRecipes ?? []).find(
    (recipe) =>
      (recipe.orgUrl && recipe.orgUrl === url) ||
      recipe.slug.toLowerCase() === baseSlug.toLowerCase(),
  );
  const id =
    existing?.id ?? `local-${createHash('sha256').update(url).digest('hex').slice(0, 12)}`;
  const slug = existing?.slug ?? baseSlug;
  const recipe: MealieRecipeDetail = {
    id,
    slug,
    name: preview?.name || metadata.title,
    description: preview?.description || metadata.summary,
    imageUrl: preview?.imageUrl ?? metadata.imageUrl,
    tags: preview && preview.tags.length > 0 ? preview.tags : metadata.tags,
    categories:
      preview && preview.categories.length > 0 ? preview.categories : metadata.categories,
    ingredients:
      preview && preview.ingredients.length > 0
        ? preview.ingredients
        : existing?.ingredients ?? [],
    instructions:
      preview && preview.instructions.length > 0
        ? preview.instructions
        : existing?.instructions ?? [],
    orgUrl: url,
  };
  const prepTime = preview?.prepTime ?? existing?.prepTime;
  const performTime = preview?.performTime ?? existing?.performTime;
  const totalTime = preview?.totalTime ?? existing?.totalTime;
  const recipeYield = preview?.recipeYield ?? existing?.recipeYield;
  if (prepTime) recipe.prepTime = prepTime;
  if (performTime) recipe.performTime = performTime;
  if (totalTime) recipe.totalTime = totalTime;
  if (recipeYield) recipe.recipeYield = recipeYield;
  return recipe;
}

function upsertLocalRecipe(recipe: MealieRecipeDetail): MealieRecipeDetail {
  const stored = updateKioskStore((store) => {
    const current = store.localRecipes ?? [];
    const index = current.findIndex(
      (item) =>
        item.id === recipe.id ||
        (item.orgUrl && recipe.orgUrl && item.orgUrl === recipe.orgUrl) ||
        item.slug.toLowerCase() === recipe.slug.toLowerCase(),
    );
    if (index >= 0) {
      current[index] = recipe;
      store.localRecipes = current;
    } else {
      store.localRecipes = [...current, recipe];
    }
    return recipe;
  });
  return structuredClone(stored);
}

function buildMealieFallbackDetail(
  identifier: string,
  input: ImportMealieRecipeInput,
  url: string,
): MealieRecipeDetail {
  const metadata = normalizeImportMetadata(input, url);
  return {
    id: identifier,
    slug: identifier,
    name: metadata.title,
    description: metadata.summary,
    imageUrl: metadata.imageUrl,
    tags: metadata.tags,
    categories: metadata.categories,
    ingredients: [],
    instructions: [],
    orgUrl: url,
  };
}

function parseCreatedIdentifier(payload: unknown): string | undefined {
  if (typeof payload === 'string') return asString(payload);
  if (!isObject(payload)) return undefined;
  const nested = isObject(payload.recipe) ? payload.recipe : undefined;
  return (
    asString(payload.slug) ??
    asString(payload.id) ??
    (nested ? asString(nested.slug) ?? asString(nested.id) : undefined)
  );
}

export async function importRecipeFromUrl(
  config: AppConfig,
  input: ImportMealieRecipeInput,
): Promise<ImportMealieRecipeResponse> {
  const url = typeof input?.url === 'string' ? input.url.trim() : '';
  if (!isValidHttpUrl(url)) {
    throw new MealieValidationError('url must be a valid http(s) URL');
  }

  const configured = Boolean(config.mealieUrl && config.mealieApiToken);
  if (configured) {
    try {
      const baseUrl = normalizeBaseUrl(config.mealieUrl);
      const response = await fetch(`${baseUrl}/api/recipes/create/url`, {
        method: 'POST',
        headers: {
          ...mealieHeaders(config),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url, includeTags: true }),
        signal: AbortSignal.timeout(Math.max(config.mealieTimeoutMs, 10000)),
      });
      if (response.ok) {
        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        const identifier = parseCreatedIdentifier(payload);
        if (identifier) {
          const detail = await getMealieRecipeDetail(config, identifier);
          const recipe = detail ?? buildMealieFallbackDetail(identifier, input, url);
          return { recipe, importedToMealie: true };
        }
      }
    } catch {
      // Fall through to storing the recipe locally.
    }
  }

  const normalizedInput: ImportMealieRecipeInput = { ...input, url };
  let preview = getCachedRecipePreview(url);
  if (!preview && !process.env.VITEST) {
    try {
      preview = await previewRecipeFromUrl(normalizedInput);
    } catch {
      preview = null;
    }
  }
  const recipe = upsertLocalRecipe(buildLocalRecipe(normalizedInput, url, preview));
  return {
    recipe,
    importedToMealie: false,
    message: configured
      ? 'Saved locally (Mealie import unavailable)'
      : 'Saved to local kitchen (Mealie demo mode)',
  };
}

export async function fetchMealieImage(
  config: AppConfig,
  recipeId: string,
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  if (!config.mealieUrl || !config.mealieApiToken) return null;
  const id = recipeId.trim();
  if (!id) return null;

  const baseUrl = normalizeBaseUrl(config.mealieUrl);
  const encodedId = encodeURIComponent(id);
  const urls = [
    `${baseUrl}/api/recipes/${encodedId}/image`,
    `${baseUrl}/api/media/recipes/${encodedId}/images/original.webp`,
  ];

  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${config.mealieApiToken}`,
        },
        signal: AbortSignal.timeout(config.mealieTimeoutMs),
      });
      if (!response.ok) continue;
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength === 0) continue;
      const contentType = response.headers.get('content-type') ?? 'image/jpeg';
      return { buffer, contentType };
    } catch {
      continue;
    }
  }

  return null;
}

export async function checkMealieHealth(
  config: AppConfig,
): Promise<{ reachable: boolean; error?: string }> {
  if (!config.mealieUrl || !config.mealieApiToken) {
    return { reachable: false, error: 'Mealie is not configured' };
  }

  const baseUrl = normalizeBaseUrl(config.mealieUrl);
  try {
    const response = await fetch(`${baseUrl}/api/app/about`, {
      headers: mealieHeaders(config),
      signal: AbortSignal.timeout(config.mealieTimeoutMs),
    });
    if (!response.ok) {
      return { reachable: false, error: `Mealie responded with HTTP ${response.status}` };
    }
    return { reachable: true };
  } catch (error) {
    return { reachable: false, error: errorMessage(error) };
  }
}
