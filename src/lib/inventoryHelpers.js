import { calculateRateTotal, findVendorRate } from "./vendorRates";

export const WASTAGE_REASONS = [
  "Spoilage / Expiry",
  "Spillage / Damage",
  "Cooking Wastage",
  "Staff Meal / Sample",
  "Other",
];

export const CATEGORY_COLOR_PRESETS = [
  { id: "orange", label: "Orange", hex: "#F97316" },
  { id: "emerald", label: "Emerald", hex: "#10B981" },
  { id: "blue", label: "Blue", hex: "#3B82F6" },
  { id: "amber", label: "Amber", hex: "#F59E0B" },
  { id: "rose", label: "Rose", hex: "#F43F5E" },
  { id: "purple", label: "Purple", hex: "#8B5CF6" },
  { id: "cyan", label: "Cyan", hex: "#06B6D4" },
  { id: "slate", label: "Slate", hex: "#64748B" },
];

export const CATEGORY_ICON_OPTIONS = [
  "📦", "🥬", "🥛", "🍗", "🌾", "🔥", "🥤", "🧁", "🧂", "🍽️", "🧹", "❄️", "🥟", "🍕", "🍜", "☕",
];

export const DEFAULT_CATEGORY_META = {
  color: "#64748B",
  icon: "📦",
};

export function resolveCategoryMeta(category, categoryMetaMap = {}) {
  const raw = categoryMetaMap?.[category];
  if (raw && typeof raw === "object") {
    return {
      color: typeof raw.color === "string" && raw.color.trim() ? raw.color.trim() : DEFAULT_CATEGORY_META.color,
      icon: typeof raw.icon === "string" && raw.icon.trim() ? raw.icon.trim() : DEFAULT_CATEGORY_META.icon,
    };
  }
  return DEFAULT_CATEGORY_META;
}

/**
 * Computes auto-replenishment order quantity using Target Par Level when set,
 * falling back to configured default order qty or minimum threshold deficit.
 */
export function computeSuggestedOrderQty({
  currentStock = null,
  minThreshold = 0,
  parLevel = 0,
  defaultOrderQty = 0,
} = {}) {
  const current = currentStock == null || !Number.isFinite(Number(currentStock))
    ? 0
    : Math.max(0, Number(currentStock));
  const par = Math.max(0, Number(parLevel) || 0);
  const ord = Math.max(0, Number(defaultOrderQty) || 0);
  const min = Math.max(0, Number(minThreshold) || 0);

  if (par > 0) {
    const deficit = par - current;
    return deficit > 0 ? Math.round(deficit * 100) / 100 : 0;
  }
  if (ord > 0) return ord;
  return Math.max(1, Math.round((min - current) * 100) / 100);
}

/**
 * Compares saved supplier rates for a given stock item and quantity.
 * Flags the lowest-cost vendor(s) and any price increase vs last history rate.
 */
export function compareVendorRatesForItem({
  itemName = "",
  qty = 1,
  unit = "kg",
  vendors = [],
  vendorRates = [],
} = {}) {
  const quantity = Math.max(0, Number(qty) || 0);
  const rows = vendors.map((vendor) => {
    const rateEntry = findVendorRate(vendorRates, vendor.id, itemName);
    if (!rateEntry) {
      return {
        vendorId: vendor.id,
        vendorName: vendor.name || "Unnamed vendor",
        phone: vendor.phone || "",
        hasRate: false,
        rate: null,
        rateUnit: unit,
        lastRate: null,
        lineTotal: null,
        priceIncreased: false,
        priceDelta: 0,
        isLowestRate: false,
      };
    }

    const rate = Number(rateEntry.rate) || 0;
    const rateUnit = String(rateEntry.rateUnit || unit || "unit").trim();
    const history = Array.isArray(rateEntry.history) ? rateEntry.history : [];
    const lastEntry = history.length > 0 ? history[history.length - 1] : null;
    const lastRate = lastEntry && Number.isFinite(Number(lastEntry.rate)) ? Number(lastEntry.rate) : null;
    const convertedTotal = calculateRateTotal(quantity, unit, rate, rateUnit);
    const lineTotal = convertedTotal != null ? convertedTotal : Math.round(rate * quantity * 100) / 100;
    const priceDelta = lastRate != null ? Math.round((rate - lastRate) * 100) / 100 : 0;

    return {
      vendorId: vendor.id,
      vendorName: vendor.name || "Unnamed vendor",
      phone: vendor.phone || "",
      hasRate: true,
      rate,
      rateUnit,
      lastRate,
      lineTotal,
      priceIncreased: lastRate != null && rate > lastRate,
      priceDelta,
      isLowestRate: false,
    };
  });

  const priced = rows.filter((row) => row.hasRate && Number.isFinite(row.lineTotal) && row.lineTotal >= 0);
  if (priced.length > 0) {
    const minTotal = Math.min(...priced.map((row) => row.lineTotal));
    rows.forEach((row) => {
      if (row.hasRate && row.lineTotal === minTotal) {
        row.isLowestRate = true;
      }
    });
  }

  return rows.sort((a, b) => {
    if (a.hasRate !== b.hasRate) return a.hasRate ? -1 : 1;
    if (a.hasRate && b.hasRate) return (a.lineTotal ?? 0) - (b.lineTotal ?? 0);
    return a.vendorName.localeCompare(b.vendorName);
  });
}

/**
 * Groups low-stock order items into consolidated supplier batches plus a
 * dedicated unassigned group for items missing a valid supplier.
 */
export function buildSupplierBatchGroups(items = [], vendors = [], vendorRates = []) {
  const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  const groups = new Map();
  const unassigned = [];

  for (const item of items) {
    const vendor = item?.vendorId ? vendorById.get(item.vendorId) : null;
    const orderQty = Math.max(0, Number(item.orderQty ?? item.suggestedOrder ?? 0));
    const rateEntry = vendor ? findVendorRate(vendorRates, vendor.id, item.name) : null;
    const unitRate = rateEntry ? Number(rateEntry.rate) || 0 : null;
    const rateUnit = rateEntry ? String(rateEntry.rateUnit || item.unit || "") : String(item.unit || "");
    const convertedLine = rateEntry && orderQty > 0
      ? calculateRateTotal(orderQty, item.unit, unitRate, rateUnit)
      : null;
    const estimatedLineTotal = convertedLine != null
      ? convertedLine
      : unitRate != null ? Math.round(unitRate * orderQty * 100) / 100 : null;

    const enriched = {
      ...item,
      orderQty,
      unitRate,
      rateUnit,
      estimatedLineTotal,
    };

    if (!vendor) {
      unassigned.push(enriched);
      continue;
    }

    if (!groups.has(vendor.id)) {
      groups.set(vendor.id, {
        vendor,
        items: [],
        estimatedTotal: 0,
        pricedCount: 0,
      });
    }
    const group = groups.get(vendor.id);
    group.items.push(enriched);
    if (estimatedLineTotal != null) {
      group.estimatedTotal += estimatedLineTotal;
      group.pricedCount += 1;
    }
  }

  return {
    supplierGroups: [...groups.values()].sort((a, b) => String(a.vendor.name || "").localeCompare(String(b.vendor.name || ""))),
    unassigned,
  };
}
