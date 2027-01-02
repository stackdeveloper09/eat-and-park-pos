import { describe, expect, it } from "vitest";
import {
  STRUCTURED_CATEGORIES,
  applyCategoryMigration,
  buildCategoryMigrationPreview,
  buildMenuCleanupReview,
  categorizeMenuItem,
  getCategoryImage,
  getDishImage,
  getItemDietTag,
  resolveStructuredCategory,
  sortCategoriesByOrder,
  suggestTypoFix,
} from "./menuCategories";

describe("menuCategories", () => {
  it("defines the 19 PDF categories in the exact required order", () => {
    expect(STRUCTURED_CATEGORIES).toEqual([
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
    expect(categorizeMenuItem({ name: "Veg Thali", category: "Meals" })).toBe("Rice & Biryani");
    expect(categorizeMenuItem({ name: "Sweet Corn Soup", category: "Soups" })).toBe("Soup");
    expect(categorizeMenuItem({ name: "Chicken Hot & Sour Soup", category: "Soups" })).toBe("Soup");
    expect(categorizeMenuItem({ name: "Butter Naan", category: "Breads & Roti" })).toBe("Indian Bread");
    expect(categorizeMenuItem({ name: "Dal Tadka", category: "Dal & Veg Mains" })).toBe("Sabji & Dal");
    expect(categorizeMenuItem({ name: "Boondi Raita", category: "Sides" })).toBe("Raita & Salad");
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

  it("maps Paneer, Tandoori, Chinese Starter, Snacks, and Beverages & Desserts correctly", () => {
    expect(categorizeMenuItem({ name: "Paneer Butter Masala", category: "Main" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Chilli Paneer", category: "Chinese" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Paneer Tikka", category: "Tandoor" })).toBe("Paneer Specials");
    expect(categorizeMenuItem({ name: "Malai Chaap", category: "Tandoor" })).toBe("Tandoori");
    expect(categorizeMenuItem({ name: "Veg Manchurian", category: "Chinese" })).toBe("Chinese Starter");
    expect(categorizeMenuItem({ name: "French Fries", category: "Fast Food" })).toBe("Snacks");
    expect(categorizeMenuItem({ name: "Cold Coffee", category: "Drinks" })).toBe("Beverages & Desserts");
    expect(categorizeMenuItem({ name: "Gulab Jamun", category: "Sweets" })).toBe("Beverages & Desserts");
    expect(categorizeMenuItem({ name: "Virgin Mojito", category: "Mocktails" })).toBe("Beverages & Desserts");
  });

  it("returns null for unmatched items so existing categories are preserved", () => {
    expect(categorizeMenuItem({ name: "Special House Combo", category: "Combos" })).toBeNull();
    expect(resolveStructuredCategory({ name: "Special House Combo", category: "Combos" })).toBe("Combos");
  });

  it("respects manual category overrides over auto keyword rules", () => {
    expect(
      resolveStructuredCategory({ name: "Chicken Roll", category: "Chicken Starters", categoryOverride: true }),
    ).toBe("Chicken Starters");
    expect(
      resolveStructuredCategory({ name: "Chicken Roll", category: "Chef's Special", categoryOverride: true }),
    ).toBe("Chef's Special");
    expect(
      resolveStructuredCategory({ name: "Paneer Tikka", category: "Tandoori" }),
    ).toBe("Tandoori");
  });

  it("sorts structured categories first in exact order and appends unmatched categories", () => {
    const sorted = sortCategoriesByOrder([
      "Custom Category",
      "Beverages & Desserts",
      "Pizza",
      "Other",
      "Momos",
      "Chicken Main Course",
      "Rolls",
      "Rice & Biryani",
      "Chicken Starters",
      "Paneer Specials",
      "Burgers & Sandwiches",
      "Pasta & Noodles",
      "Chef's Special",
      "Tandoori",
      "Soup",
      "Snacks",
      "Chinese Starter",
      "Indian Main Course",
      "Indian Bread",
      "Sabji & Dal",
      "Raita & Salad",
    ]);
    expect(sorted).toEqual([
      ...STRUCTURED_CATEGORIES,
      "Custom Category",
      "Other",
    ]);
  });

  it("preserves numbered Firestore categories and sorts them numerically", () => {
    const categories = [
      "15. Chai, Coffee & Cold Drinks",
      "2. Party Deals",
      "1. Value Combos & Party Deals",
    ];
    const menu = [
      { id: "m1", name: "Cold Coffee", category: categories[0] },
      { id: "m2", name: "Chicken Roll", category: categories[1] },
      { id: "m3", name: "Paneer Butter Masala", category: categories[2] },
    ];

    expect(menu.map(resolveStructuredCategory)).toEqual(categories);
    expect(sortCategoriesByOrder(categories)).toEqual([categories[2], categories[1], categories[0]]);
    expect(buildCategoryMigrationPreview(menu).changes).toEqual([]);
  });

  it("prefers Firestore category images and falls back by leading category number", () => {
    expect(getCategoryImage("15. Chai, Coffee & Cold Drinks", "https://example.com/category.jpg"))
      .toBe("https://example.com/category.jpg");
    expect(getCategoryImage("15. Chai, Coffee & Cold Drinks"))
      .toBe("/images/menu/15-beverages.jpg");
    expect(getCategoryImage("Unnumbered category")).toBe("");
  });

  it("resolves smart dish photos with explicit URL priority and category fallback", () => {
    expect(getDishImage({ name: "Masala Maggi", image: "https://example.com/maggi.jpg" }))
      .toBe("https://example.com/maggi.jpg");
    expect(getDishImage({ name: "Cheese Maggi", category: "3. Quick Bites & Evening Snacks" }))
      .toBe("/images/dishes/masala-maggi.jpg");
    expect(getDishImage({ name: "Peri-peri French Fries", category: "3. Quick Bites & Evening Snacks" }))
      .toBe("/images/dishes/french-fries.jpg");
    expect(getDishImage({ name: "Veg Burger", category: "3. Quick Bites & Evening Snacks" }))
      .toBe("/images/dishes/burger.jpg");
    expect(getDishImage({ name: "Grilled Veg Club Sandwich", category: "3. Quick Bites & Evening Snacks" }))
      .toBe("/images/dishes/grilled-sandwich.jpg");
    expect(getDishImage({ name: "Chicken Kathi Roll", category: "5. Momos & Kathi Rolls" }))
      .toBe("/images/dishes/kathi-roll.jpg");
    expect(getDishImage({ name: "Paneer Momos (Steam)", category: "5. Momos & Kathi Rolls" }))
      .toBe("/images/dishes/steam-momos.jpg");
    expect(getDishImage({ name: "Veg Hakka Noodles", category: "7. Chinese Noodles & Pasta" }))
      .toBe("/images/dishes/hakka-noodles.jpg");
    expect(getDishImage({ name: "Hyderabadi Chicken Biryani", category: "12. Rice & Biryani" }))
      .toBe("/images/dishes/chicken-biryani.jpg");
    expect(getDishImage({ name: "Paneer Butter Masala", category: "8. Veg & Paneer Main Course" }))
      .toBe("/images/dishes/paneer-butter-masala.jpg");
    expect(getDishImage({ name: "Butter Chicken", category: "9. Chicken Main Course" }))
      .toBe("/images/dishes/butter-chicken.jpg");
    expect(getDishImage({ name: "Chicken Tikka (8 Pc)", category: "6. Starters & Tandoor" }))
      .toBe("/images/dishes/tandoori-tikka.jpg");
    expect(getDishImage({ name: "Cold Coffee", category: "15. Chai, Coffee & Cold Drinks" }))
      .toBe("/images/menu/15-beverages.jpg");
    expect(getDishImage({ name: "Special House Dish", category: "2. Chef's Signatures (Must Try)" }))
      .toBe("/images/menu/02-chefs-signatures.jpg");
  });

  it("detects duplicates, Paneer Tikka split, known typos, and price reviews non-destructively", () => {
    const menu = [
      { id: "1", name: "Chicken Lemon Coriander Soup", category: "Soup", price: 180, veg: false },
      { id: "2", name: "Chicken Lemon Coriander Soup", category: "Soup", price: 160, veg: false },
      { id: "3", name: "Paneer Tikka (8 Pc)", category: "Tandoori", price: 330, veg: true },
      { id: "4", name: "Paneer Tikka (6 Pc)", category: "Paneer Specials", price: 299, veg: true },
      { id: "5", name: "Cheese Brust Pizza", category: "Pizza", price: 240, veg: true },
      { id: "6", name: "Kadhi Chicken", category: "Chicken Main Course", price: 320, veg: false },
      { id: "7", name: "Kadhi Pakora", category: "Sabji & Dal", price: 160, veg: true },
      { id: "8", name: "Chicken Seek Kabab", category: "Tandoori", price: 280, veg: false },
      { id: "9", name: "Veg Roll", category: "Rolls", price: 0, veg: true },
      { id: "10", name: "Plain Rice", category: "Rice & Biryani", price: 120, veg: true },
    ];

    expect(suggestTypoFix("Cheese Brust Pizza")?.toName).toBe("Cheese Burst Pizza");
    expect(suggestTypoFix("Kadhi Chicken")?.toName).toBe("Kadhai Chicken");
    expect(suggestTypoFix("Kadhi Pakora")).toBeNull();
    expect(suggestTypoFix("Chicken Seek Kabab")?.toName).toBe("Chicken Seekh Kabab");

    const review = buildMenuCleanupReview(menu);
    expect(review.duplicates.map((d) => d.kind)).toEqual(["duplicate", "split"]);
    expect(review.typos.map((t) => t.toName)).toEqual([
      "Cheese Burst Pizza",
      "Kadhai Chicken",
      "Chicken Seekh Kabab",
    ]);
    expect(review.priceReviews.map((p) => p.name)).toEqual(["Veg Roll", "Plain Rice"]);
  });

  it("resolves Veg / Non-Veg tags accurately", () => {
    expect(getItemDietTag({ name: "Paneer Tikka", veg: true })).toBe("veg");
    expect(getItemDietTag({ name: "Chicken Tikka", veg: false })).toBe("non-veg");
    expect(getItemDietTag({ name: "Bread Omelette" })).toBe("non-veg");
    expect(getItemDietTag({ name: "Plain Rice" })).toBe("veg");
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
        name: "Special Combo",
        category: "Combos",
        price: 299,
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
    expect(menu[0].category).toBe("Chicken");
  });
});
