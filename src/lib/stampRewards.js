export const DEFAULT_STAMP_REWARD_THRESHOLD = 10;

export function normalizeStampRewardThreshold(value) {
  const threshold = Number(value);
  return Number.isInteger(threshold) && threshold >= 1 && threshold <= 100
    ? threshold
    : DEFAULT_STAMP_REWARD_THRESHOLD;
}
