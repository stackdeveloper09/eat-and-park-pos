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
});
