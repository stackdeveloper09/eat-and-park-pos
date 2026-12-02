export const DEFAULT_VENDOR_CATEGORIES = [
  "Gas & Fuel",
  "Vegetables & Fruits",
  "Dairy & Poultry",
  "Grocery & Dry Goods",
  "Packaging",
  "Beverages",
  "Other",
];

export const VENDOR_ITEM_TEMPLATES = {
  "Gas & Fuel": [
    { name: "Commercial gas cylinder", unit: "cylinder" },
    { name: "LPG cylinder", unit: "cylinder" },
  ],
  "Vegetables & Fruits": [
    { name: "Onion", unit: "kg" },
    { name: "Tomato", unit: "kg" },
    { name: "Potato", unit: "kg" },
    { name: "Seasonal fruit", unit: "kg" },
  ],
  "Dairy & Poultry": [
    { name: "Milk", unit: "litre" },
    { name: "Paneer", unit: "kg" },
    { name: "Eggs", unit: "dozen" },
    { name: "Chicken", unit: "kg" },
  ],
  "Grocery & Dry Goods": [
    { name: "Rice", unit: "kg" },
    { name: "Cooking oil", unit: "litre" },
    { name: "Flour", unit: "kg" },
    { name: "Spices", unit: "pack" },
  ],
  Packaging: [
    { name: "Takeaway container", unit: "pack" },
    { name: "Paper bag", unit: "pack" },
  ],
  Beverages: [
    { name: "Bottled water", unit: "case" },
    { name: "Soft drink", unit: "case" },
  ],
  Other: [],
};

export function vendorCategory(vendor) {
  const category = String(vendor?.category || "").trim();
  return category || "Other";
}

export function collectVendorCategories(vendors = [], savedCustomCategories = []) {
  const custom = [...new Set([
    ...vendors.map(vendorCategory),
    ...savedCustomCategories.map((category) => String(category || "").trim()),
  ].filter((category) => category && !DEFAULT_VENDOR_CATEGORIES.includes(category)))]
    .sort((a, b) => a.localeCompare(b));
  return [...DEFAULT_VENDOR_CATEGORIES, ...custom];
}
