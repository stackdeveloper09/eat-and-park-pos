import { describe, expect, it } from "vitest";
import {
  getMenuBookPhotoStatus,
  matchesMenuBookFilter,
  resolveBulkFavoriteTarget,
  smartArrangeMenuBookCategories,
  standardizePortionLabel,
} from "./menuBookHelpers";

describe("menuBookHelpers", () => {
  it("arranges categories into the logical Menu Book order", () => {
    const result = smartArrangeMenuBookCategories([
      "Beverages",
      "Desserts",
      "Rice & Biryani",
      "Breads",
      "Main Course",
      "Starters",
      "Chef's Special",
    ]);
    expect(result).toEqual([
      "Chef's Special",
      "Starters",
      "Main Course",
      "Breads",
      "Rice & Biryani",
      "Desserts",
      "Beverages",
    ]);
  });

  it("standardizes lowercase and inconsistent portion labels", () => {
    expect(standardizePortionLabel("full")).toBe("Full");
    expect(standardizePortionLabel("HALF")).toBe("Half");
    expect(standardizePortionLabel("qtr")).toBe("Quarter");
    expect(standardizePortionLabel("quarter")).toBe("Quarter");
    expect(standardizePortionLabel("half-full")).toBe("Half / Full");
    expect(standardizePortionLabel("Paneer Momos (6 pcs)")).toBe("6 Pc");
    expect(standardizePortionLabel("1 plate")).toBe("1 Plate");
    expect(standardizePortionLabel("250ml")).toBe("250 ml");
    expect(standardizePortionLabel("Plain Dish")).toBe("");
  });

  it("classifies photo status accurately", () => {
    expect(getMenuBookPhotoStatus({ imageUrl: "" })).toBe("Missing");
    expect(getMenuBookPhotoStatus({ imageUrl: "https://example.com/a.jpg", isBroken: true })).toBe("Broken");
    expect(getMenuBookPhotoStatus({ imageUrl: "https://example.com/a.jpg", isAutoFilled: true })).toBe("Auto-filled");
    expect(getMenuBookPhotoStatus({ imageUrl: "https://example.com/a.jpg" })).toBe("Custom");
  });

  it("filters Menu Book items by missing photos, no portion, and hidden", () => {
    expect(matchesMenuBookFilter({ imageUrl: "" }, "missing_photos")).toBe(true);
    expect(matchesMenuBookFilter({ imageUrl: "https://x.com/a.jpg" }, "missing_photos", { isBroken: true })).toBe(true);
    expect(matchesMenuBookFilter({ imageUrl: "https://x.com/a.jpg" }, "missing_photos", { isBroken: false })).toBe(false);
    expect(matchesMenuBookFilter({ portionLabel: "None" }, "no_portion", { portionLabel: "None" })).toBe(true);
    expect(matchesMenuBookFilter({ portionLabel: "Full" }, "no_portion", { portionLabel: "Full" })).toBe(false);
    expect(matchesMenuBookFilter({ hideInMenuBook: true }, "hidden")).toBe(true);
    expect(matchesMenuBookFilter({ hideInMenuBook: false }, "hidden")).toBe(false);
  });

  it("resolves bulk favorite toggle target cleanly", () => {
    expect(resolveBulkFavoriteTarget([{ favorite: true }, { favorite: false }])).toBe(true);
    expect(resolveBulkFavoriteTarget([{ favorite: true }, { favorite: true }])).toBe(false);
    expect(resolveBulkFavoriteTarget([])).toBe(false);
  });
});
