export const STRUCTURED_CATEGORIES = [
  "Momos",
  "Rolls",
  "Pasta & Noodles",
  "Burgers & Sandwiches",
  "Pizza",
  "Paneer Specials",
  "Chicken Starters",
  "Chicken Main Course",
  "Rice & Biryani",
  "Beverages & Desserts",
];

const STRUCTURED_CATEGORY_SET = new Set(STRUCTURED_CATEGORIES);

const DISH_TYPE_RULES = [
  { category: "Momos", pattern: /\b(momos?|dumplings?)\b/i },
  { category: "Rolls", pattern: /\b(rolls?|kathi|shawarma|frankie|wraps?)\b/i },
  {
    category: "Pasta & Noodles",
    pattern: /\b(pasta|noodles?|chow\s?mein|chowmin|spaghetti|macaroni|penne|hakka|chop\s?suey|choupsey|thukpa|ramen|lo\s?mein|maggi)\b/i,
  },
  {
    category: "Burgers & Sandwiches",
    pattern: /\b(burgers?|sandwich(?:es)?|panini|hot\s?dogs?|club\s+sandwich|grilled\s+sandwich)\b/i,
  },
  { category: "Pizza", pattern: /\b(pizzas?|margherita|farmhouse|calzone)\b/i },
  {
    category: "Rice & Biryani",
    pattern: /\b(biry?ani|biriyani|pulao|pulav|fried\s+rice|jeera\s+rice|steam(?:ed)?\s+rice|schezwan\s+rice|khichdi|tehri|rice)\b/i,
  },
  {
    category: "Beverages & Desserts",
    pattern:
      /\b(beverages?|drinks?|milkshakes?|shakes?|coffee|chai|tea|lassi|juice|mojito|mocktail|lemonade|nimbu|shikanji|soda|coke|pepsi|sprite|fanta|thums?\s?up|thumbs?\s?up|cold\s+drink|soft\s+drink|water|smoothie|cooler|buttermilk|chaach|jaljeera|falooda|desserts?|ice[\s-]?cream|gulab\s+jamun|jamun|rasmalai|rasgulla|brownie|cake|pastry|halwa|kheer|kulfi|sundae|pudding|mousse|waffle|dough?nut|jalebi|rabri|phirni)\b/i,
  },
];

const EXCLUDE_FROM_PROTEIN_REMAP = /\b(soups?|thali|combo|platter)\b/i;
const CHICKEN_PATTERN = /\b(chicken|murgh|tangdi|drumsticks?|loll[iy]pop|wings?)\b/i;
const PANEER_PATTERN = /\bpaneer\b/i;
const CHICKEN_MAIN_PATTERN =
  /\b(gravy|curry|masala|butter\s+chicken|kadhai|kadai|handi|korma|do\s?pyaza|lababdar|rogan|kolhapuri|nihari|bharta|raara|rara|saag|palak|bhuna|makhani|hyderabadi|mughlai|stew|rezala|patiala|angara|changezi|dehati|ahuna|champaran|punjabi)\b/i;
const CHICKEN_STARTER_PATTERN =
  /\b(tikka|kebabs?|kababs?|tandoori|loll[iy]pop|wings?|tangdi|drumsticks?|65|chill?i|chilly|manchurian|dry|fry|fried|pakor[ae]|pakod[ae]|crispy|popcorn|nuggets?|fingers?|cutlets?|starters?|snacks?|afghani|malai|seekh|reshmi|hariyali|pepper\s+dry|salt\s*(?:&|and)\s*pepper|dragon|roast(?:ed)?|honey|bbq|barbecue|strips|satay|tawa)\b/i;
const STARTER_CATEGORY_PATTERN = /\b(starter|snack|tandoor|kebab|kabab|appetiz|appetis)/i;
const DESSERT_CATEGORY_PATTERN = /\b(sweet|dessert|beverage|drink|shake|bakery)\b/i;

function isStructuredCategory(category) {
  return STRUCTURED_CATEGORY_SET.has(String(category || "").trim());
}

/**
 * Maps a menu item to one of the 10 structured categories using dish-type
 * priority BEFORE protein keywords (e.g. "Chicken Roll" -> "Rolls",
 * "Paneer Momos" -> "Momos").
 *
 * Returns null if the item does not match any structured category so callers
 * can safely keep the item's existing category.
 */
export function categorizeMenuItem(item) {
  const name = String(item?.name || "").trim();
  const existingCat = String(item?.category || "").trim();

  if (!name && !existingCat) return null;

  // 1. Check dish-type keywords in item NAME first (highest priority).
  for (const rule of DISH_TYPE_RULES) {
    if (rule.pattern.test(name)) return rule.category;
  }

  // 2. Keep soups/thalis/combos/platters in their existing category when name didn't match a dish type.
  if (EXCLUDE_FROM_PROTEIN_REMAP.test(name) || EXCLUDE_FROM_PROTEIN_REMAP.test(existingCat)) {
    return null;
  }

  // 3. Check dish-type keywords in existing category (e.g., an item named "Classic Margherita" or "Oreo Blast" in Shakes).
  for (const rule of DISH_TYPE_RULES) {
    if (rule.pattern.test(existingCat)) return rule.category;
  }
  if (DESSERT_CATEGORY_PATTERN.test(existingCat)) {
    return "Beverages & Desserts";
  }

  // 4. Protein-based classification runs ONLY after dish-type checks.
  if (CHICKEN_PATTERN.test(name) || (CHICKEN_PATTERN.test(existingCat) && !PANEER_PATTERN.test(name))) {
    if (CHICKEN_MAIN_PATTERN.test(name)) return "Chicken Main Course";
    if (CHICKEN_STARTER_PATTERN.test(name)) return "Chicken Starters";
    if (STARTER_CATEGORY_PATTERN.test(existingCat) && !CHICKEN_MAIN_PATTERN.test(existingCat)) {
      return "Chicken Starters";
    }
    return "Chicken Main Course";
  }

  if (PANEER_PATTERN.test(name)) {
    return "Paneer Specials";
  }

  return null;
}

/**
 * Returns the effective display category for Customer QR / POS browsing without
 * hiding or dropping unmatched items. Manual overrides (categoryOverride: true
 * or an item already assigned to a structured category) are preserved verbatim.
 */
export function resolveStructuredCategory(item) {
  const existing = String(item?.category || item?.subCategory || item?.cat || "").trim();
  if (item?.categoryOverride === true && existing) return existing;
  if (isStructuredCategory(existing)) return existing;
  const matched = categorizeMenuItem(item);
  if (matched) return matched;
  return existing || "Main";
}

/**
 * Sorts a list of category names so the 10 structured categories always appear
 * first in their exact canonical order, followed by any unmatched existing
 * categories (preserving relative order). Never drops any category.
 */
export function sortCategoriesByOrder(categories = []) {
  const rank = new Map(STRUCTURED_CATEGORIES.map((name, index) => [name, index]));
  const unique = [];
  const seen = new Set();

  for (const raw of categories) {
    const name = String(raw || "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }

  const originalIndex = new Map(unique.map((name, index) => [name, index]));
  return unique.sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b) ? rank.get(b) : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
  });
}

/**
 * Builds a non-destructive preview of proposed bulk category changes without
 * mutating any input items. Preserves manually overridden items and leaves
 * unmatched items on their existing category.
 */
export function buildCategoryMigrationPreview(menu = []) {
  const changes = [];
  const unchanged = [];
  const locked = [];
  const countsByTarget = {};

  for (const item of menu) {
    const currentCategory = String(item?.category || "").trim();
    if (item?.categoryOverride === true) {
      locked.push({ id: item.id, name: item.name, currentCategory, reason: "Manual override" });
      countsByTarget[currentCategory || "Uncategorized"] =
        (countsByTarget[currentCategory || "Uncategorized"] || 0) + 1;
      continue;
    }

    const suggested = categorizeMenuItem(item);
    if (!suggested || suggested === currentCategory) {
      unchanged.push({
        id: item.id,
        name: item.name,
        currentCategory,
        reason: suggested ? "Already organized" : "No rule match (kept existing)",
      });
      countsByTarget[currentCategory || "Uncategorized"] =
        (countsByTarget[currentCategory || "Uncategorized"] || 0) + 1;
      continue;
    }

    changes.push({
      id: item.id,
      name: item.name,
      fromCategory: currentCategory || "Uncategorized",
      toCategory: suggested,
    });
    countsByTarget[suggested] = (countsByTarget[suggested] || 0) + 1;
  }

  return {
    total: menu.length,
    changes,
    unchanged,
    locked,
    countsByTarget,
  };
}

/**
 * Applies a previously previewed category mapping to a menu array without
 * touching IDs, prices, variants, tax/GST fields, image, or imageUrl.
 */
export function applyCategoryMigration(menu = [], changes = []) {
  const byId = new Map(changes.map((entry) => [entry.id, entry.toCategory]));
  return menu.map((item) => {
    if (!byId.has(item.id)) return item;
    return { ...item, category: byId.get(item.id) };
  });
}
