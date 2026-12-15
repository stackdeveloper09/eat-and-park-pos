import { describe, expect, it } from "vitest";
import {
  isHappyHourActive,
  isHappyHourEligible,
  normalizeHappyHourOffer,
} from "./happyHour";

const indiaTime = (hour, minute = 0) => Date.UTC(2026, 0, 15, hour - 5, minute - 30);

describe("Happy Hour offer helpers", () => {
  it("is active from 12:00 through 15:59 India time only when enabled", () => {
    expect(isHappyHourActive(true, indiaTime(12))).toBe(true);
    expect(isHappyHourActive(true, indiaTime(15, 59))).toBe(true);
    expect(isHappyHourActive(true, indiaTime(16))).toBe(false);
    expect(isHappyHourActive(false, indiaTime(13))).toBe(false);
  });

  it("requires a selected cart category when configured", () => {
    expect(isHappyHourEligible({ categories: ["Combos"] }, ["Drinks"])).toBe(false);
    expect(isHappyHourEligible({ categories: ["Combos"] }, ["Combos"])).toBe(true);
    expect(isHappyHourEligible({ categories: [] }, [])).toBe(true);
  });

  it("normalizes persisted values to a bounded percentage and unique categories", () => {
    expect(normalizeHappyHourOffer({ enabled: true, percent: 140, categories: ["Combos", "Combos", ""] }))
      .toEqual({ enabled: true, percent: 100, categories: ["Combos"] });
  });
});
