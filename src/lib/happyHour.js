export const DEFAULT_HAPPY_HOUR_OFFER = {
  enabled: false,
  percent: 10,
  categories: [],
};

export function isHappyHourActive(enabled, now = Date.now()) {
  if (!enabled) return false;
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(now));
  const hour = Number(parts.find(part => part.type === "hour")?.value);
  return hour >= 12 && hour < 16;
}

export function isHappyHourEligible(offer, itemCategories) {
  const selected = Array.isArray(offer?.categories)
    ? offer.categories.map(category => String(category).trim()).filter(Boolean)
    : [];
  if (!selected.length) return true;
  const present = new Set((itemCategories || []).map(category => String(category).trim()));
  return selected.some(category => present.has(category));
}

export function normalizeHappyHourOffer(value) {
  const categories = Array.isArray(value?.categories)
    ? [...new Set(value.categories.filter(category => typeof category === "string").map(category => category.trim()).filter(Boolean))]
    : [];
  const rawPercent = Number(value?.percent);
  return {
    enabled: value?.enabled === true,
    percent: Number.isFinite(rawPercent) ? Math.min(100, Math.max(1, rawPercent)) : DEFAULT_HAPPY_HOUR_OFFER.percent,
    categories,
  };
}
