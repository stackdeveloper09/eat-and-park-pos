import { describe, expect, it } from "vitest";
import {
  buildSupplierBatchGroups,
  compareVendorRatesForItem,
  computeSuggestedOrderQty,
  resolveCategoryMeta,
} from "./inventoryHelpers";

describe("inventoryHelpers", () => {
  it("computes suggested order qty from target par level minus current stock", () => {
    expect(computeSuggestedOrderQty({ currentStock: 3, minThreshold: 5, parLevel: 12, defaultOrderQty: 6 })).toBe(9);
    expect(computeSuggestedOrderQty({ currentStock: 14, minThreshold: 5, parLevel: 12, defaultOrderQty: 6 })).toBe(0);
    expect(computeSuggestedOrderQty({ currentStock: 2, minThreshold: 5, parLevel: 0, defaultOrderQty: 8 })).toBe(8);
    expect(computeSuggestedOrderQty({ currentStock: 2, minThreshold: 5, parLevel: 0, defaultOrderQty: 0 })).toBe(3);
  });

  it("compares vendor rates, marks lowest rate, and flags price increases", () => {
    const vendors = [
      { id: "v1", name: "Arpit Kirana Store", phone: "9876543210" },
      { id: "v2", name: "Maharaja Bread", phone: "9876543211" },
      { id: "v3", name: "No Rate Vendor", phone: "" },
    ];
    const vendorRates = [
      { vendorId: "v1", itemName: "Oil", itemKey: "oil", rate: 160, rateUnit: "litre", history: [{ rate: 145, rateUnit: "litre", at: 1 }] },
      { vendorId: "v2", itemName: "Oil", itemKey: "oil", rate: 150, rateUnit: "litre", history: [{ rate: 155, rateUnit: "litre", at: 1 }] },
    ];

    const compared = compareVendorRatesForItem({ itemName: "Oil", qty: 5, unit: "litre", vendors, vendorRates });
    expect(compared[0].vendorId).toBe("v2");
    expect(compared[0].isLowestRate).toBe(true);
    expect(compared[0].lineTotal).toBe(750);
    expect(compared[0].priceIncreased).toBe(false);

    expect(compared[1].vendorId).toBe("v1");
    expect(compared[1].isLowestRate).toBe(false);
    expect(compared[1].priceIncreased).toBe(true);
    expect(compared[1].priceDelta).toBe(15);

    expect(compared[2].hasRate).toBe(false);
  });

  it("consolidates supplier batches and isolates unassigned items", () => {
    const vendors = [
      { id: "v1", name: "Arpit Kirana Store", phone: "9876543210" },
    ];
    const vendorRates = [
      { vendorId: "v1", itemName: "Sugar", itemKey: "sugar", rate: 45, rateUnit: "kg", history: [] },
    ];
    const items = [
      { id: "i1", name: "Sugar", unit: "kg", orderQty: 10, vendorId: "v1" },
      { id: "i2", name: "Salt", unit: "kg", orderQty: 2, vendorId: "v1" },
      { id: "i3", name: "Paneer", unit: "kg", orderQty: 5, vendorId: "" },
    ];

    const { supplierGroups, unassigned } = buildSupplierBatchGroups(items, vendors, vendorRates);
    expect(supplierGroups).toHaveLength(1);
    expect(supplierGroups[0].items).toHaveLength(2);
    expect(supplierGroups[0].estimatedTotal).toBe(450);
    expect(unassigned).toHaveLength(1);
    expect(unassigned[0].name).toBe("Paneer");
  });

  it("resolves category meta with safe defaults", () => {
    expect(resolveCategoryMeta("Dairy", { Dairy: { color: "#3B82F6", icon: "🥛" } })).toEqual({ color: "#3B82F6", icon: "🥛" });
    expect(resolveCategoryMeta("Unknown", {})).toEqual({ color: "#64748B", icon: "📦" });
  });
});
