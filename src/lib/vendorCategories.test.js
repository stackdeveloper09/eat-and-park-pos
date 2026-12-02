import { describe, expect, test } from "vitest";
import {
  collectVendorCategories, DEFAULT_VENDOR_CATEGORIES, vendorCategory,
} from "./vendorCategories";

describe("vendor categories", () => {
  test("provides defaults and includes stored custom categories", () => {
    expect(collectVendorCategories([{ category: "Local farm" }])).toEqual([
      ...DEFAULT_VENDOR_CATEGORIES.slice(0, -1),
      "Other",
      "Local farm",
    ]);
  });

  test("treats legacy vendor records without a category as Other", () => {
    expect(vendorCategory({ name: "Legacy supplier" })).toBe("Other");
  });

  test("keeps saved custom categories when no vendor is assigned", () => {
    expect(collectVendorCategories([], ["Bakery", "Packaging", " Bakery "])).toEqual([
      ...DEFAULT_VENDOR_CATEGORIES,
      "Bakery",
    ]);
  });
});
