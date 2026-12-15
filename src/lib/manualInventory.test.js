import { describe, expect, it } from "vitest";
import {
  inventoryStockDocumentId,
  inventoryRowChanged,
  manualStockChange,
  shouldMigrateInventoryBalance,
  stockForInventoryRow,
  stockFromDailyEntry,
} from "./manualInventory";

describe("manual inventory persistence helpers", () => {
  it("uses safe name-based stock document IDs shared with recipe inventory", () => {
    expect(inventoryStockDocumentId(" Flour ")).toBe("flour");
    expect(inventoryStockDocumentId("Inventory/State")).toBe("inventory%2Fstate");
    expect(inventoryStockDocumentId("Items")).toBe("");
  });

  it("carries a legacy daily closing balance into a new day", () => {
    expect(stockFromDailyEntry({ open: 20, inn: 5, close: 17 })).toBe(17);
    expect(stockFromDailyEntry({ open: 17, inn: 3, close: "" })).toBe(20);
    expect(stockFromDailyEntry({ open: "", inn: "", close: "" })).toBeNull();
  });

  it("adds incoming stock to the durable balance when opening is blank", () => {
    expect(stockForInventoryRow({ open: "", inn: 4, close: "" }, 10)).toBe(14);
    expect(stockForInventoryRow({ open: "", inn: "", close: "" }, 10)).toBe(10);
  });

  it("records manual changes as a delta without losing the resulting balance", () => {
    expect(manualStockChange(
      { id: "flour", name: "Flour", unit: "kg" },
      { open: 10, inn: 4, close: 12 },
      10,
    )).toEqual({
      itemId: "flour",
      name: "Flour",
      unit: "kg",
      previousStock: 10,
      quantityDelta: 2,
      currentStock: 12,
    });
  });

  it("detects changed daily input even when the closing balance is unchanged", () => {
    expect(inventoryRowChanged({ open: 10, inn: 5, close: 12 }, { open: 10, inn: 3, close: 12 })).toBe(true);
    expect(inventoryRowChanged({ open: "10", inn: "", close: "" }, { open: 10, inn: null, close: "" })).toBe(false);
  });

  it("migrates only missing or older balances and preserves newer inventory records", () => {
    expect(shouldMigrateInventoryBalance(null, 0, 15, 100)).toBe(true);
    expect(shouldMigrateInventoryBalance(10, 50, 15, 100)).toBe(true);
    expect(shouldMigrateInventoryBalance(15, 100, 10, 50)).toBe(false);
    expect(shouldMigrateInventoryBalance(10, 50, 15, 50)).toBe(false);
  });
});
