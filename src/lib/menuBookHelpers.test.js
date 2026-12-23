import { describe, expect, it } from "vitest";
import {
  buildMenuBookSections,
  deduplicateMenuBookItems,
  filterMenuBookItems,
  getMenuBookDietTag,
  getMenuBookPhotoStatus,
  MENU_BOOK_SECTION_NAMES,
  matchesMenuBookFilter,
  resolveBulkFavoriteTarget,
  sortMenuBookItems,
  smartArrangeMenuBookCategories,
  standardizePortionLabel,
} from "./menuBookHelpers";

describe("menuBookHelpers", () => {
  it("defines the exact digital menu section order", () => {
    expect(MENU_BOOK_SECTION_NAMES).toEqual([
      "Chef's Special",
      "Starters & Chinese",
      "Snacks & Rolls",
      "Tandoori",
      "Indian Bread",
      "Raita & Salad",
      "Main Course",
      "Pasta & Noodles",
      "Rice & Biryani",
      "Beverages & Desserts",
    ]);
  });

  it("cleans and deduplicates items, keeps the latest entry, and groups unknown categories", () => {
    const sections = buildMenuBookSections([
      { id: "old", name: "Paneer Tikka ()", category: "Paneer Specials", isVeg: true },
      { id: "latest", name: " paneer   tikka ", category: "Paneer Specials", isVeg: true },
      { id: "starter", name: "Veg Momos", category: "Momos", isVeg: true },
      { id: "custom", name: "House Special", category: "Custom Sides", isVeg: true },
      { id: "hidden", name: "Hidden Dish", category: "Tandoori", hideInMenuBook: true },
    ]);

    expect(sections.find(({ title }) => title === "Starters & Chinese").items.map(({ name }) => name)).toEqual(["Veg Momos"]);
    expect(sections.find(({ title }) => title === "Main Course").items.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: "custom", name: "House Special" },
      { id: "latest", name: "paneer tikka" },
    ]);
    expect(deduplicateMenuBookItems([
      { name: "Paneer Tikka ()" },
      { name: "paneer tikka" },
    ])).toEqual([{ name: "paneer tikka" }]);
  });

  it("sorts vegetarian dishes first, filters by diet, and prioritizes non-veg name signals", () => {
    const items = [
      { name: "Fish Pasta", isVeg: true },
      { name: "Paneer Pasta", isVeg: true },
      { name: "Chicken Pasta", isVeg: true },
      { name: "Aloo Pasta", isVeg: true },
    ];

    expect(sortMenuBookItems(items).map(({ name }) => name)).toEqual([
      "Aloo Pasta",
      "Paneer Pasta",
      "Chicken Pasta",
      "Fish Pasta",
    ]);
    expect(filterMenuBookItems(items, "veg").map(({ name }) => name)).toEqual(["Paneer Pasta", "Aloo Pasta"]);
    expect(filterMenuBookItems(items, "non-veg").map(({ name }) => name)).toEqual(["Fish Pasta", "Chicken Pasta"]);
    for (const name of ["Chicken Curry", "Mutton Curry", "Egg Curry", "Fish Curry", "Prawn Curry", "Non-Veg Curry", "Omelet"]) {
      expect(getMenuBookDietTag({ name, isVeg: true })).toBe("non-veg");
    }
  });

  it("arranges categories into the official Menu Book PDF order and preserves fallback order", () => {
    const result = smartArrangeMenuBookCategories([
      "Beverages & Desserts",
      "Raita & Salad",
      "Rice & Biryani",
      "Sabji & Dal",
      "Indian Bread",
      "Chicken Main Course",
      "Indian Main Course",
      "Paneer Specials",
      "Chinese Starter",
      "Pasta & Noodles",
      "Snacks",
      "Burgers & Sandwiches",
      "Pizza",
      "Soup",
      "Rolls",
      "Tandoori",
      "Chicken Starters",
      "Momos",
      "Chef's Special",
      "Custom Sides",
    ]);
    expect(result).toEqual([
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
      "Custom Sides",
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
