import { describe, expect, it } from "vitest";
import {
  STRUCTURED_CATEGORIES,
  applyCategoryMigration,
  buildCategoryMigrationPreview,
  categorizeMenuItem,
  resolveStructuredCategory,
  sortCategoriesByOrder,
} from "./menuCategories";

describe("menuCategories", () => {
  it("defines the 10 structured categories in the exact required order", () => {
    expect(STRUCTURED_CATEGORIES).toEqual([
      "Momos",
      "Rolls",
      "Pasta & Noodles",
      "Burgers & Sandwiches",
      "Pizza",
      "Paneer Specials",
      "Chicken Starters",
      "Chicken Main Course",
      "Rice & Biryani",
      "Beverages & Desserts",
    ]);
  });

  it("prioritizes dish-type keywords before protein keywords", () => {
    expect(categorizeMenuItem({ name: "Chicken Roll", category: "Chicken" })).toBe("Rolls");
    expect(categorizeMenuItem({ name: "Paneer Momos", category: "Paneer" })).toBe("Momos");
    expect(categorizeMenuItem({ name: "Chicken Momos (Steam)", category: "Chicken" })).toBe("Momos");
    expect(categorizeMenuItem({ name: "Paneer Roll", category: "Snacks" })).toBe("Rolls");
    expect(categorizeMenuItem({ name: "Chicken Hakka Noodles", category: "Chinese" })).toBe("Pasta & Noodles");
    expect(categorizeMenuItem({ name: "Paneer Red Sauce Pasta", category: "Continental" })).toBe("Pasta & Noodles");
    expect(categorizeMenuItem({ name: "Chicken Zinger Burger", category: "Fast Food" })).toBe("Burgers & Sandwiches");
    expect(categorizeMenuItem({ name: "Paneer Grilled Sandwich", category: "Snacks" })).toBe("Burgers & Sandwiches");
    expect(categorizeMenuItem({ name: "Chicken Tikka Pizza", category: "Pizza" })).toBe("Pizza");
    expect(categorizeMenuItem({ name: "Paneer Pizza", category: "Paneer" })).toBe("Pizza");
    expect(categorizeMenuItem({ name: "Chicken Fried Rice", category: "Chinese" })).toBe("Rice & Biryani");
    expect(categorizeMenuItem({ name: "Chicken Biryani", category: "Main Course" })).toBe("Rice & Biryani");
    expect(categorizeMenuItem({ name: "Paneer Pulao", category: "Rice" })).toBe("Rice & Biryani");
  });

  it("separates Chicken Starters from Chicken Main Course accurately", () => {
    expect(categorizeMenuItem({ name: "Chicken Tikka", category: "Tandoor" })).toBe("Chicken Starters");
    expect(categorizeMenuItem({ name: "Chicken Lollipop", category: "Chinese" })).toBe("Chicken Starters");
    expect(categorizeMenuItem({ name: "Chilli Chicken Dry", category: "Chinese" })).toBe("Chicken Starters");
    expect(categorizeMenuItem({ name: "Chicken Tandoori Half", category: "Tandoor" })).toBe("Chicken Starters");
    expect(categorizeMenuItem({ name: "Chicken Tikka Masala", category: "Main" })).toBe("Chicken Main Course");
    expect(categorizeMenuItem({ name: "Butter Chicken", category: "Main" })).toBe("Chicken Main Course");
    expect(categorizeMenuItem({ name: "Kadhai Chicken", category: "Chicken" })).toBe("Chicken Main Course");
    expect(categorizeMenuItem({ name: "Chilli Chicken Gravy", category: "Chinese" })).toBe("Chicken Main Course");
    expect(categorizeMenuItem({ name: "Chicken Curry", category: "Main" })).toBe("Chicken Main Course");
  });

  it("maps Paneer mains/starters and beverages/desserts correctly", () => {
    expect(categorizeMenuItem({ name: "Paneer Butter Masala", category: "Main" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Chilli Paneer", category: "Chinese" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Paneer Tikka", category: "Tandoor" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Cold Coffee", category: "Drinks" })).toBe("Beverages & Desserts");
    expect(categorizeMenuItem({ name: "Gulab Jamun", category: "Sweets" })).toBe("Beverages & Desserts");
    expect(categorizeMenuItem({ name: "Virgin Mojito", category: "Mocktails" })).toBe("Beverages & Desserts");
  });

  it("returns null for unmatched items so existing categories are preserved", () => {
    expect(categorizeMenuItem({ name: "Dal Tadka", category: "Dal & Veg Mains" })).toBeNull();
    expect(categorizeMenuItem({ name: "Butter Naan", category: "Breads & Roti" })).toBeNull();
    expect(categorizeMenuItem({ name: "Sweet Corn Soup", category: "Soups" })).toBeNull();
    expect(categorizeMenuItem({ name: "Chicken Hot & Sour Soup", category: "Soups" })).toBeNull();
    expect(resolveStructuredCategory({ name: "Dal Tadka", category: "Dal & Veg Mains" })).toBe("Dal & Veg Mains");
  });

  it("respects manual category overrides over auto keyword rules", () => {
    expect(
      resolveStructuredCategory({ name: "Chicken Roll", category: "Chicken Starters", categoryOverride: true }),
    ).toBe("Chicken Starters");
    expect(
      resolveStructuredCategory({ name: "Chicken Roll", category: "Chef Specials", categoryOverride: true }),
    ).toBe("Chef Specials");
    expect(
      resolveStructuredCategory({ name: "Chicken Roll", category: "Chicken Main Course" }),
    ).toBe("Chicken Main Course");
  });

  it("sorts structured categories first in exact order and appends unmatched categories", () => {
    const sorted = sortCategoriesByOrder([
      "Breads & Roti",
      "Beverages & Desserts",
      "Pizza",
      "Dal",
      "Momos",
      "Chicken Main Course",
      "Rolls",
      "Rice & Biryani",
      "Chicken Starters",
      "Paneer Specials",
      "Burgers & Sandwiches",
      "Pasta & Noodles",
    ]);
    expect(sorted).toEqual([
      ...STRUCTURED_CATEGORIES,
      "Breads & Roti",
      "Dal",
    ]);
  });

  it("builds a non-destructive migration preview and preserves all non-category item fields", () => {
    const menu = [
      {
        id: "m1",
        name: "Chicken Roll",
        category: "Chicken",
        price: 150,
        veg: false,
        variants: { Single: 150, Double: 240 },
        image: "https://example.com/roll.jpg",
        imageUrl: "https://example.com/roll-hd.jpg",
      },
      {
        id: "m2",
        name: "Paneer Momos",
        category: "Paneer",
        price: 120,
        veg: true,
        categoryOverride: true,
      },
      {
        id: "m3",
        name: "Butter Naan",
        category: "Breads",
        price: 40,
        veg: true,
      },
    ];

    const preview = buildCategoryMigrationPreview(menu);
    expect(preview.total).toBe(3);
    expect(preview.changes).toEqual([
      { id: "m1", name: "Chicken Roll", fromCategory: "Chicken", toCategory: "Rolls" },
    ]);
    expect(preview.locked).toHaveLength(1);
    expect(preview.unchanged).toHaveLength(1);

    const updated = applyCategoryMigration(menu, preview.changes);
    expect(updated[0]).toEqual({
      ...menu[0],
      category: "Rolls",
    });
    expect(updated[1]).toBe(menu[1]);
    expect(updated[2]).toBe(menu[2]);
    // Ensure original array was not mutated
    expect(menu[0].category).toBe("Chicken");
  });
});
