import { getItemDietTag, resolveStructuredCategory, STRUCTURED_CATEGORIES } from "./menuCategories";

export const MENU_BOOK_SECTION_GROUPS = [
  { title: "Chef's Special", categories: ["Chef's Special"] },
  { title: "Starters & Chinese", categories: ["Momos", "Chicken Starters", "Soup", "Chinese Starter"] },
  { title: "Snacks & Rolls", categories: ["Snacks", "Rolls", "Pizza", "Burgers & Sandwiches"] },
  { title: "Tandoori", categories: ["Tandoori"] },
  { title: "Indian Bread", categories: ["Indian Bread"] },
  { title: "Raita & Salad", categories: ["Raita & Salad"] },
  {
    title: "Main Course",
    categories: ["Sabji & Dal", "Indian Main Course", "Chicken Main Course", "Paneer Specials"],
  },
  { title: "Pasta & Noodles", categories: ["Pasta & Noodles"] },
  { title: "Rice & Biryani", categories: ["Rice & Biryani"] },
  { title: "Beverages & Desserts", categories: ["Beverages & Desserts"] },
];

export const MENU_BOOK_SECTION_NAMES = MENU_BOOK_SECTION_GROUPS.map(({ title }) => title);

const MENU_BOOK_SECTION_BY_CATEGORY = new Map(
  MENU_BOOK_SECTION_GROUPS.flatMap(({ title, categories }) =>
    categories.map((category) => [category.toLowerCase(), title]),
  ),
);

export function cleanMenuBookItemName(value) {
  return String(value || "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeMenuBookItemName(value) {
  return cleanMenuBookItemName(value).toLowerCase();
}

export function deduplicateMenuBookItems(items = []) {
  const latestByName = new Map();
  for (const item of items) {
    const name = cleanMenuBookItemName(item?.name);
    const key = normalizeMenuBookItemName(name);
    if (!key) continue;
    latestByName.set(key, {
      ...item,
      name,
      ...(item.menuBookDisplayName != null
        ? { menuBookDisplayName: cleanMenuBookItemName(item.menuBookDisplayName) }
        : {}),
    });
  }
  return [...latestByName.values()];
}

export function getMenuBookDietTag(item) {
  const text = `${item?.name || ""} ${item?.category || ""}`.toLowerCase();
  if (/\b(non[\s-]?veg|chicken|mutton|lamb|fish|prawn|shrimp|seafood|meat|keema|egg|eggs|anda|omelets?|omelettes?|omlette|bhurji|beef|pork)\b/.test(text)) {
    return "non-veg";
  }
  return getItemDietTag(item);
}

export function sortMenuBookItems(items = []) {
  return [...items].sort((a, b) => {
    const dietOrder = Number(getMenuBookDietTag(a) !== "veg") - Number(getMenuBookDietTag(b) !== "veg");
    return dietOrder || cleanMenuBookItemName(a?.name).localeCompare(cleanMenuBookItemName(b?.name), undefined, { sensitivity: "base" });
  });
}

export function filterMenuBookItems(items = [], filter = "all") {
  if (filter === "veg") return items.filter((item) => getMenuBookDietTag(item) === "veg");
  if (filter === "non-veg") return items.filter((item) => getMenuBookDietTag(item) === "non-veg");
  return items;
}

export function buildMenuBookSections(menu = []) {
  const groupedItems = new Map(MENU_BOOK_SECTION_NAMES.map((name) => [name, []]));
  const visibleItems = deduplicateMenuBookItems(menu.filter((item) => item?.hideInMenuBook !== true));

  for (const item of visibleItems) {
    const category = resolveStructuredCategory(item);
    const section = MENU_BOOK_SECTION_BY_CATEGORY.get(category.toLowerCase()) || "Main Course";
    groupedItems.get(section).push(item);
  }

  return MENU_BOOK_SECTION_GROUPS.map(({ title }) => ({
    title,
    items: sortMenuBookItems(groupedItems.get(title)),
  }));
}

export const MENU_BOOK_PORTION_OPTIONS = [
  "None",
  "1 Plate",
  "Quarter",
  "Half",
  "Full",
  "Half / Full",
  "1 Bowl",
  "2 Pc",
  "4 Pc",
  "6 Pc",
  "8 Pc",
  "250 ml",
  "Custom",
];

// Official Menu Book PDF category order takes priority; regex flow is fallback for custom names.
const STRUCTURED_RANK = new Map(STRUCTURED_CATEGORIES.map((name, index) => [name.toLowerCase(), index]));

const MENU_BOOK_CATEGORY_FLOW = [
  /chef|bestseller|best seller|specials?\b|signature|combo/,
  /starter|snack|appetizer|appetiser|soup|tandoor|kebab|momo|roll|chaat|fries|burger|sandwich|wrap/,
  /main[\s-]?course|paneer|chicken|mutton|egg|fish|meat|dal|curry|curries|veg|chinese|noodle|pasta|pizza|chowmein|thali|gravy/,
  /bread|roti|naan|paratha|kulcha|chapati/,
  /biryani|rice|pulao|pulav/,
  /dessert|sweet|ice[\s-]?cream|cake|brownie|halwa|jamun|rasmalai|kulfi|pastry/,
  /beverage|drink|shake|mocktail|lassi|tea|coffee|juice|mojito|soda|water|cold[\s-]?drink/,
];

export function rankMenuBookCategory(category) {
  const normalized = String(category || "").toLowerCase().trim();
  if (STRUCTURED_RANK.has(normalized)) {
    return STRUCTURED_RANK.get(normalized);
  }
  const index = MENU_BOOK_CATEGORY_FLOW.findIndex((pattern, patternIndex) => {
    // Prevent "non-veg" or "veg" from shadowing explicit rice/biryani/bread/dessert/beverage categories.
    const candidate = patternIndex === 2
      ? normalized.replace(/\b(non[\s-]?veg|veg)\s+(biryani|rice|pulao|soup|momos?|rolls?|noodles?|pasta|pizza|burgers?|sandwiches?|starter|snacks?)\b/g, "$2")
      : normalized;
    return pattern.test(candidate);
  });
  return index < 0
    ? STRUCTURED_CATEGORIES.length + MENU_BOOK_CATEGORY_FLOW.length
    : STRUCTURED_CATEGORIES.length + index;
}

export function smartArrangeMenuBookCategories(categories = []) {
  return [...categories].sort((a, b) => rankMenuBookCategory(a) - rankMenuBookCategory(b) || String(a).localeCompare(String(b)));
}

/**
 * Normalizes inconsistent or lowercase portion strings into standardized labels
 * (Full, Half, Quarter, Half / Full, N Pc, 1 Plate, 1 Bowl, 250 ml).
 * Returns "" when no standardized portion can be inferred.
 */
export function standardizePortionLabel(...values) {
  const source = values
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .join(" ");
  if (!source) return "";

  const pieceMatch = source.match(/\(?\s*(\d+)\s*(?:pc|pcs|piece|pieces)\s*\)?/i);
  if (pieceMatch) return `${Number(pieceMatch[1])} Pc`;

  if (/\b(half\s*(?:\/|&|and|-)\s*full|full\s*(?:\/|&|and|-)\s*half)\b/i.test(source)) {
    return "Half / Full";
  }
  if (/\b(qtr|quarter)\b/i.test(source)) return "Quarter";
  if (/\bhalf\b/i.test(source)) return "Half";
  if (/\bfull\b/i.test(source)) return "Full";
  if (/\b1\s*(?:plate|platter)\b/i.test(source) || /^plate$/i.test(source)) return "1 Plate";
  if (/\b1\s*bowl\b/i.test(source) || /^bowl$/i.test(source)) return "1 Bowl";
  if (/\b250\s*ml\b/i.test(source)) return "250 ml";
  return "";
}

export function getMenuBookPhotoStatus({ imageUrl = "", legacyImage = "", isBroken = false, isAutoFilled = false } = {}) {
  const activeUrl = String(imageUrl || legacyImage || "").trim();
  if (!activeUrl) return "Missing";
  if (isBroken) return "Broken";
  if (isAutoFilled) return "Auto-filled";
  return "Custom";
}

export function matchesMenuBookFilter(item, filter = "all", { isBroken = false, portionLabel = "" } = {}) {
  if (filter === "all") return true;
  if (filter === "missing_photos") {
    const hasUrl = Boolean(String(item?.imageUrl || item?.image || "").trim());
    return !hasUrl || isBroken;
  }
  if (filter === "no_portion") {
    const effective = String(portionLabel || item?.portionLabel || item?.portion || "").trim();
    return !effective || effective === "None";
  }
  if (filter === "hidden") {
    return item?.hideInMenuBook === true;
  }
  return true;
}

/**
 * Computes a deterministic next favorite state for a batch of selected items:
 * if any selected item is not yet a favorite, pins all selected; otherwise unpins all.
 */
export function resolveBulkFavoriteTarget(selectedItems = []) {
  return selectedItems.some((item) => item?.favorite !== true);
}
