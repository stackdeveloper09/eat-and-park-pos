export const STRUCTURED_CATEGORIES = [
  "Chef's Special",
  "Momos",
  "Chicken Starters",
  "Tandoori",
  "Rolls",
  "Soup",
  "Pizza",
  "Burgers & Sandwiches",
  "Snacks",
  "Pasta & Noodles",
  "Chinese Starter",
  "Paneer Specials",
  "Indian Main Course",
  "Chicken Main Course",
  "Indian Bread",
  "Sabji & Dal",
  "Rice & Biryani",
  "Raita & Salad",
  "Beverages & Desserts",
];

const STRUCTURED_CATEGORY_SET = new Set(STRUCTURED_CATEGORIES);

const DISH_TYPE_RULES = [
  { category: "Momos", pattern: /\b(momos?|dumplings?)\b/i },
  { category: "Rolls", pattern: /\b(rolls?|kathi|shawarma|frankie|wraps?)\b/i },
  { category: "Soup", pattern: /\b(soups?|shorba|manchow)\b/i },
  { category: "Pizza", pattern: /\b(pizzas?|margherita|farmhouse|calzone)\b/i },
  {
    category: "Burgers & Sandwiches",
    pattern: /\b(burgers?|sandwich(?:es)?|panini|hot\s?dogs?|club\s+sandwich|grilled\s+sandwich)\b/i,
  },
  {
    category: "Pasta & Noodles",
    pattern: /\b(pasta|noodles?|chow\s?mein|chowmin|spaghetti|macaroni|penne|hakka|chop\s?suey|choupsey|thukpa|ramen|lo\s?mein|maggi)\b/i,
  },
  {
    category: "Rice & Biryani",
    pattern: /\b(biry?ani|biriyani|pulao|pulav|fried\s+rice|jeera\s+rice|steam(?:ed)?\s+rice|schezwan\s+rice|khichdi|tehri|rice|thalis?)\b/i,
  },
  {
    category: "Indian Bread",
    pattern: /\b(roti|naan|paratha|kulcha|chapati|chapatti|phulka|lachha|bhatura|poori|puri)\b/i,
  },
  {
    category: "Raita & Salad",
    pattern: /\b(raita|salad|papad)\b/i,
  },
  {
    category: "Beverages & Desserts",
    pattern:
      /\b(beverages?|drinks?|milkshakes?|shakes?|coffee|chai|tea|lassi|juice|mojito|mocktail|lemonade|nimbu|shikanji|soda|coke|pepsi|sprite|fanta|thums?\s?up|thumbs?\s?up|cold\s+drink|soft\s+drink|water|smoothie|cooler|buttermilk|chaach|jaljeera|falooda|desserts?|ice[\s-]?cream|gulab\s+jamun|jamun|rasmalai|rasgulla|brownie|cake|pastry|halwa|kheer|kulfi|sundae|pudding|mousse|waffle|dough?nut|jalebi|rabri|phirni)\b/i,
  },
];

const EXCLUDE_FROM_PROTEIN_REMAP = /\b(combo|platter)\b/i;
const CHEF_SPECIAL_PATTERN = /\bchef'?s?\s*specials?\b/i;
const CHICKEN_PATTERN = /\b(chicken|murgh|tangdi|drumsticks?|loll[iy]pop|wings?)\b/i;
const PANEER_PATTERN = /\bpaneer\b/i;
const CHICKEN_MAIN_PATTERN =
  /\b(gravy|curry|masala|butter\s+chicken|kadhai|kadai|handi|korma|do\s?pyaza|lababdar|rogan|kolhapuri|nihari|bharta|raara|rara|saag|palak|bhuna|makhani|hyderabadi|mughlai|stew|rezala|patiala|angara|changezi|dehati|ahuna|champaran|punjabi)\b/i;
const CHICKEN_STARTER_PATTERN =
  /\b(tikka|kebabs?|kababs?|tandoori|loll[iy]pop|wings?|tangdi|drumsticks?|65|chill?i|chilly|manchurian|dry|fry|fried|pakor[ae]|pakod[ae]|crispy|popcorn|nuggets?|fingers?|cutlets?|starters?|snacks?|afghani|malai|seekh|reshmi|hariyali|pepper\s+dry|salt\s*(?:&|and)\s*pepper|dragon|roast(?:ed)?|honey|bbq|barbecue|strips|satay|tawa)\b/i;
const TANDOORI_PATTERN = /\b(tandoor|tandoori|seekh|seek|kebabs?|kababs?|tikka|malai\s+chaap|afghani\s+chaap)\b/i;
const CHINESE_STARTER_PATTERN =
  /\b(manchurian|chilli\s+potato|honey\s+chilli|crispy\s+corn|baby\s+corn|chilli\s+mushroom|chilli\s+chaap|chilli\s+gobi|dragon\s+veg|salt\s*(?:&|and)\s*pepper)\b/i;
const SNACKS_PATTERN = /\b(french\s+fries|fries|finger\s+chips|masala\s+corn|sweet\s+corn|pakor[ae]|pakod[ae]|cutlets?|nuggets?|bread\s+omelette|peanut\s+masala|chana\s+chilli|snacks?)\b/i;
const SABJI_DAL_PATTERN = /\b(dal|daal|chole|chana\s+masala|rajma|mix\s+veg|aloo|bhindi|gobhi|gobi|baingan|jeera\s+aloo|mushroom\s+masala|mushroom\s+do\s+pyaza|palak\s+corn|veg\s+kofta|malai\s+kofta|kadhi\s+pakora)\b/i;
const INDIAN_MAIN_PATTERN = /\b(mutton|lamb|fish|egg\s+curry|egg\s+masala|keema|curry|masala|handi|kadhai|kadai|korma|do\s?pyaza|lababdar|rogan|bhuna|makhani|kolhapuri|hyderabadi|mughlai)\b/i;
const STARTER_CATEGORY_PATTERN = /\b(starter|snack|tandoor|kebab|kabab|appetiz|appetis)/i;
const DESSERT_CATEGORY_PATTERN = /\b(sweet|dessert|beverage|drink|shake|bakery)\b/i;

function isStructuredCategory(category) {
  return STRUCTURED_CATEGORY_SET.has(String(category || "").trim());
}

function getNumberedCategoryOrder(category) {
  const match = /^\s*(\d+)\.\s+/.exec(String(category || ""));
  return match ? Number(match[1]) : null;
}

const NUMBERED_CATEGORY_IMAGES = {
  1: "/images/menu/01-value-combos.jpg",
  2: "/images/menu/02-chefs-signatures.jpg",
  3: "/images/menu/03-quick-bites.jpg",
  4: "/images/menu/04-hot-soups.jpg",
  5: "/images/menu/05-momos-rolls.jpg",
  6: "/images/menu/06-starters-tandoor.jpg",
  7: "/images/menu/07-noodles-pasta.jpg",
  8: "/images/menu/08-veg-paneer-mains.jpg",
  9: "/images/menu/09-chicken-mains.jpg",
  10: "/images/menu/10-mutton-specials.jpg",
  11: "/images/menu/11-fish-egg.jpg",
  12: "/images/menu/12-rice-biryani.jpg",
  13: "/images/menu/13-breads.jpg",
  14: "/images/menu/14-raita-salad.jpg",
  15: "/images/menu/15-beverages.jpg",
};

const NAMED_CATEGORY_IMAGES = {
  "value combos": "/images/menu/01-value-combos.jpg",
  "combos": "/images/menu/01-value-combos.jpg",
  "chef's special": "/images/menu/02-chefs-signatures.jpg",
  "chef's signatures": "/images/menu/02-chefs-signatures.jpg",
  "quick bites": "/images/menu/03-quick-bites.jpg",
  "snacks": "/images/menu/03-quick-bites.jpg",
  "burgers & sandwiches": "/images/menu/03-quick-bites.jpg",
  "soup": "/images/menu/04-hot-soups.jpg",
  "soups": "/images/menu/04-hot-soups.jpg",
  "hot soups": "/images/menu/04-hot-soups.jpg",
  "momos": "/images/menu/05-momos-rolls.jpg",
  "rolls": "/images/menu/05-momos-rolls.jpg",
  "momos & rolls": "/images/menu/05-momos-rolls.jpg",
  "starters & tandoor": "/images/menu/06-starters-tandoor.jpg",
  "chicken starters": "/images/menu/06-starters-tandoor.jpg",
  "tandoori": "/images/menu/06-starters-tandoor.jpg",
  "pasta & noodles": "/images/menu/07-noodles-pasta.jpg",
  "noodles & pasta": "/images/menu/07-noodles-pasta.jpg",
  "veg & paneer mains": "/images/menu/08-veg-paneer-mains.jpg",
  "paneer specials": "/images/menu/08-veg-paneer-mains.jpg",
  "sabji & dal": "/images/menu/08-veg-paneer-mains.jpg",
  "chicken mains": "/images/menu/09-chicken-mains.jpg",
  "chicken main course": "/images/menu/09-chicken-mains.jpg",
  "mutton specials": "/images/menu/10-mutton-specials.jpg",
  "fish & egg": "/images/menu/11-fish-egg.jpg",
  "rice & biryani": "/images/menu/12-rice-biryani.jpg",
  "breads": "/images/menu/13-breads.jpg",
  "indian bread": "/images/menu/13-breads.jpg",
  "raita & salad": "/images/menu/14-raita-salad.jpg",
  "beverages": "/images/menu/15-beverages.jpg",
  "beverages & desserts": "/images/menu/15-beverages.jpg",
};

export function getCategoryImage(category, image) {
  if (image) return image;
  const numbered = NUMBERED_CATEGORY_IMAGES[getNumberedCategoryOrder(category)];
  if (numbered) return numbered;
  const key = String(category || "").trim().toLowerCase();
  return NAMED_CATEGORY_IMAGES[key] || "";
}

export function toMenuItemSlug(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Verified WebP item photos present in /public/images/menu/items/<slug>.webp
export const ITEM_IMAGE_SLUGS = new Set([
  "afghani-malai-soya-chaap-8-pc",
  "bread-omlet",
  "butter-naan",
  "champaran-handi-mutton-8-pc",
  "cheese-cigar-roll-8-pc",
  "cheese-maggi",
  "chef-s-surprise-kuch-v-lao-non-veg",
  "chef-s-surprise-kuch-v-lao-veg",
  "chicken-butter-masala-4-pc",
  "chicken-fry-momo-8-pc",
  "chicken-handi-4-pc",
  "chicken-hot-n-sour-soup",
  "chicken-kathi-roll",
  "chicken-kurkure-momo-8-pc",
  "chicken-lemon-coriander-soup",
  "chicken-lollipop-6-pc",
  "chicken-lollipop-dry-gravy-8-pc",
  "chicken-manchow-soup",
  "chicken-manchurian-dry-gravy-8-pc",
  "chicken-pan-fry-momo-8-pc",
  "chicken-salt-and-pepper-8-pc",
  "chicken-sandwich",
  "chicken-steam-momo-8-pc",
  "chicken-sweet-corn-soup",
  "chicken-tandoori-momo-8-pc",
  "chicken-tikka-8-pc",
  "chicken-tikka-roll",
  "classic-french-fries",
  "cold-coffee",
  "creamy-red-sauce-pasta",
  "creamy-white-sauce-pasta",
  "crispy-baby-corn-chilli-dry-gravy-8-pc",
  "crispy-chilli-potato",
  "crispy-corn",
  "crispy-corn-chaat",
  "dal-makhni",
  "dal-tadka",
  "eat-and-park-d-egg-roll",
  "eat-and-park-special-pizza",
  "eat-and-park-spl-chicken-roll",
  "efc-fry-chicken",
  "egg-pakoda",
  "french-fries",
  "gang-of-2-hangout-combo-sharing",
  "garlic-bread-cheese",
  "garlic-bread-plain",
  "grilled-paneer-club-sandwich",
  "grilled-veg-club-sandwich",
  "honey-chilli-potato",
  "hot-garlic-paneer-mushroom-babycorn-manchurian-8-pc",
  "hydrabadi-chicken-biryani",
  "loaded-cheese-fries",
  "masala-french-fries",
  "masala-maggi",
  "mint-mojito",
  "mushroom-chilli-dry-gravy",
  "mushroom-grilled-tikka-roll",
  "mushroom-soup",
  "mushroom-tikka",
  "non-veg-tandoori-platter-8-pc",
  "onion-pakoda-8-pc",
  "paneer-achari-tikka-8-pc",
  "paneer-angara-8-pc",
  "paneer-chilli-dry-gravy-8-pc",
  "paneer-fry-momo-8-pc",
  "paneer-grilled-tikka-roll",
  "paneer-kathi-roll",
  "paneer-kurkure-momo-8-pc",
  "paneer-lahshuni-tikka-8-pc",
  "paneer-malai-tikka-8-pc",
  "paneer-manchurian-dry-gravy-8-pc",
  "paneer-pan-fry-momo-8-pc",
  "paneer-roll",
  "paneer-steam-momo-8-pc",
  "paneer-tandoori-momo-8-pc",
  "paneer-tikka-8-pc",
  "peri-peri-french-fries",
  "soya-chaap-chilli-dry-gravy",
  "soya-malai-chaap",
  "soya-mashala-chap",
  "sweet-corn-soup",
  "the-campus-chill-combo-solo",
  "the-non-veg-power-combo-solo",
  "the-quick-bite-combo-solo",
  "tomato-soup",
  "veg-burger",
  "veg-cheese-burst-roll",
  "veg-fry-momo-8-pc",
  "veg-hakka-noodles",
  "veg-hot-n-sour-soup",
  "veg-kathi-roll",
  "veg-kurkure-momo-8-pc",
  "veg-manchow-soup",
  "veg-manchurian-dry-gravy-8-pc",
  "veg-momos-fried",
  "veg-momos-steam",
  "veg-pan-fry-momo-8-pc",
  "veg-roll",
  "veg-salt-and-pepper-8-pc",
  "veg-sandwich",
  "veg-seek-kabab-8-pc",
  "veg-sizzler-platter",
  "veg-steam-momo-8-pc",
  "veg-tandoori-momo-8-pc",
]);

/**
 * Returns the dish image URL:
 * 1. Explicit Firestore image (`item.image` / `item.imageUrl`)
 * 2. Local optimized WebP item photo (`/images/menu/items/<slug>.webp`)
 * 3. Category image fallback (`/images/menu/0X-*.jpg`)
 * 4. "" so the UI renders its clean placeholder icon
 */
export function getDishImage(item) {
  const explicit = String(item?.image || item?.imageUrl || "").trim();
  if (explicit) return explicit;
  const slug = toMenuItemSlug(item?.name);
  if (slug && ITEM_IMAGE_SLUGS.has(slug)) {
    return `/images/menu/items/${slug}.webp`;
  }
  return getCategoryImage(item?.category);
}

/**
 * Returns "veg" or "non-veg" consistently across POS, Menu Book, and Customer QR Menu.
 */
export function getItemDietTag(item) {
  if (item?.veg === false || item?.isVeg === false) return "non-veg";
  if (item?.veg === true || item?.isVeg === true) return "veg";
  const declared = [item?.type, item?.diet, item?.dietType, item?.foodType, item?.vegType]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean)
    .join(" ");
  if (/non[\s-]?veg|\begg\b|\banda\b/.test(declared)) return "non-veg";
  if (/\bveg(etarian)?\b/.test(declared)) return "veg";
  const text = `${item?.name || ""} ${item?.category || ""}`.toLowerCase();
  if (/\b(chicken|mutton|lamb|fish|prawn|shrimp|seafood|meat|keema|egg|eggs|anda|omelette|omlette|bhurji|beef|pork)\b/.test(text)) {
    return "non-veg";
  }
  return "veg";
}

/**
 * Maps a menu item to one of the 19 structured PDF categories using dish-type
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
  if (getNumberedCategoryOrder(existingCat) !== null) return null;

  // Preserve explicit Chef's Special assignments.
  if (CHEF_SPECIAL_PATTERN.test(existingCat)) return "Chef's Special";

  // 1. Check dish-type keywords in item NAME first (highest priority).
  for (const rule of DISH_TYPE_RULES) {
    if (rule.pattern.test(name)) return rule.category;
  }

  // 2. Keep combos/platters in their existing category when name didn't match a dish type.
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

  // 5. Additional PDF menu categories (non-chicken, non-paneer).
  if (CHINESE_STARTER_PATTERN.test(name)) return "Chinese Starter";
  if (TANDOORI_PATTERN.test(name)) return "Tandoori";
  if (SNACKS_PATTERN.test(name)) return "Snacks";
  if (SABJI_DAL_PATTERN.test(name)) return "Sabji & Dal";
  if (INDIAN_MAIN_PATTERN.test(name)) return "Indian Main Course";
  if (/\bchinese\b/i.test(existingCat)) return "Chinese Starter";
  if (/\btandoor/i.test(existingCat)) return "Tandoori";
  if (/\bsnack/i.test(existingCat)) return "Snacks";
  if (/\b(dal|sabji|sabzi)\b/i.test(existingCat)) return "Sabji & Dal";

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
  if (getNumberedCategoryOrder(existing) !== null) return existing;
  if (isStructuredCategory(existing)) return existing;
  const matched = categorizeMenuItem(item);
  if (matched) return matched;
  return existing || "Main";
}

/**
 * Sorts numbered categories first numerically, then the 19 structured categories
 * in canonical order, followed by other categories in their existing order.
 * Never drops any category.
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
    const numberedA = getNumberedCategoryOrder(a);
    const numberedB = getNumberedCategoryOrder(b);
    if (numberedA !== null || numberedB !== null) {
      if (numberedA === null) return 1;
      if (numberedB === null) return -1;
      return numberedA - numberedB || (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
    }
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

const TYPO_RULES = [
  {
    pattern: /\bbrust\b/gi,
    replace: (match) => (match[0] === match[0].toLowerCase() ? "burst" : "Burst"),
    reason: '"Brust" → "Burst"',
  },
  {
    pattern: /\bkadhi\b/gi,
    shouldApply: (name) => !/\bkadhi\s*(pakora|chawal)\b/i.test(name) && /\b(chicken|paneer|mushroom|veg|mix|egg|mutton|fish|soya|chaap)\b/i.test(name),
    replace: (match) => (match[0] === match[0].toLowerCase() ? "kadhai" : "Kadhai"),
    reason: '"Kadhi" → "Kadhai"',
  },
  {
    pattern: /\bseek\s+(k[ae]bab)\b/gi,
    replace: (match, kabab) => `${match[0] === match[0].toLowerCase() ? "seekh" : "Seekh"} ${kabab}`,
    reason: '"Seek Kabab" → "Seekh Kabab"',
  },
];

const KNOWN_PRICE_REVIEW_NAMES = new Set([
  "veg roll",
  "veg burger",
  "veg sandwich",
  "paneer paratha",
  "plain rice",
  "bread omelette",
  "bread omlette",
]);

function normalizeDishNameKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\(\s*\d+\s*(?:pc|pcs|piece|pieces)\s*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function suggestTypoFix(name) {
  const original = String(name || "").trim();
  if (!original) return null;
  let updated = original;
  const reasons = [];
  for (const rule of TYPO_RULES) {
    if (rule.shouldApply && !rule.shouldApply(updated)) continue;
    if (rule.pattern.test(updated)) {
      rule.pattern.lastIndex = 0;
      updated = updated.replace(rule.pattern, rule.replace);
      reasons.push(rule.reason);
    }
    rule.pattern.lastIndex = 0;
  }
  return updated !== original ? { fromName: original, toName: updated, reasons } : null;
}

/**
 * Builds a non-destructive review report for duplicates/splits, known typos,
 * and missing/glitched prices. Never mutates or deletes any menu items.
 */
export function buildMenuCleanupReview(menu = []) {
  const groups = new Map();
  const typos = [];
  const priceReviews = [];

  for (const item of menu) {
    const rawName = String(item?.name || "").trim();
    const key = normalizeDishNameKey(rawName);
    if (key) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }

    const typo = suggestTypoFix(rawName);
    if (typo) {
      typos.push({
        id: item.id,
        category: item.category || "Uncategorized",
        price: Number(item.price) || 0,
        ...typo,
      });
    }

    const numPrice = Number(item?.price);
    const missingOrBadPrice = !Number.isFinite(numPrice) || numPrice <= 0;
    const isKnownPriceCheck = KNOWN_PRICE_REVIEW_NAMES.has(key);
    if (missingOrBadPrice || isKnownPriceCheck) {
      priceReviews.push({
        id: item.id,
        name: rawName || "Unnamed dish",
        category: item.category || "Uncategorized",
        price: Number.isFinite(numPrice) ? numPrice : 0,
        veg: getItemDietTag(item) === "veg",
        reason: missingOrBadPrice ? "Missing or invalid price" : "Verify printed menu price",
      });
    }
  }

  const duplicates = [];
  for (const [key, items] of groups.entries()) {
    if (items.length < 2) continue;
    const distinctPrices = new Set(items.map((item) => Number(item.price) || 0));
    const distinctCategories = new Set(items.map((item) => String(item.category || "").trim()));
    const isPaneerTikkaSplit = key === "paneer tikka" && (distinctPrices.size > 1 || distinctCategories.size > 1);
    duplicates.push({
      key,
      displayName: items[0]?.name || key,
      kind: isPaneerTikkaSplit ? "split" : "duplicate",
      note: isPaneerTikkaSplit
        ? "Split entry (e.g. 8 Pc Tandoori vs 6 Pc Paneer Specials) — keep both or remove one."
        : distinctPrices.size > 1
          ? "Same dish with different prices — keep only the correct price."
          : "Duplicate dish name — review and keep one.",
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category || "Uncategorized",
        portion: item.portion || "",
        price: Number(item.price) || 0,
        veg: getItemDietTag(item) === "veg",
      })),
    });
  }

  return {
    duplicates,
    typos,
    priceReviews,
    totalIssues: duplicates.length + typos.length + priceReviews.length,
  };
}
