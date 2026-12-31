export const DEFAULT_STAMP_REWARD_THRESHOLD = 10;
export const STAMP_THRESHOLD_STORAGE_KEY = "eatpark_stamp_threshold";

export function normalizeStampRewardThreshold(value) {
  const threshold = Number(value);
  return Number.isInteger(threshold) && threshold >= 1 && threshold <= 100
    ? threshold
    : DEFAULT_STAMP_REWARD_THRESHOLD;
}

export function readCachedStampThreshold() {
  try {
    const raw = localStorage.getItem(STAMP_THRESHOLD_STORAGE_KEY);
    if (raw === null || raw === "") return null;
    const threshold = Number(raw);
    return Number.isInteger(threshold) && threshold >= 1 && threshold <= 100
      ? threshold
      : null;
  } catch {
    return null;
  }
}

export function saveCachedStampThreshold(value) {
  const threshold = Number(value);
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) return;
  try {
    localStorage.setItem(STAMP_THRESHOLD_STORAGE_KEY, String(threshold));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
