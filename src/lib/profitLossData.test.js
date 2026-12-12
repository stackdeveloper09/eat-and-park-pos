import { describe, expect, test, vi } from "vitest";

vi.mock("../firebase", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  doc: vi.fn(() => ({})),
  onSnapshot: vi.fn(),
  runTransaction: vi.fn(),
  setDoc: vi.fn(),
}));

import { calculateProfitLossData } from "./profitLossData";

describe("Profit & Loss calculations", () => {
  const now = new Date(2026, 11, 12, 12).getTime();
  const settings = {
    restaurantRent: 28000,
    roomRent: 5000,
    miscellaneousCost: 1000,
    foodCostPercent: 35,
    defaultFoodCostPercent: 35,
    manualDailyTarget: 5000,
    manualStaffSalaryEnabled: false,
    foodCostMode: "recipe",
  };
  const staff = [
    { active: true, monthlySalary: 20000 },
    { active: false, monthlySalary: 9000 },
  ];
  const orders = [
    { createdAt: now - 60000, finalTotal: 1000, calculatedFoodCost: 250, calculatedFoodCostAt: now - 60000 },
    { createdAt: now - 30000, finalTotal: 2000 },
    { createdAt: now - 120000, finalTotal: 500, status: "cancelled" },
  ];
  const vendorRequirements = [
    { status: "Received", receivedAmount: 1200, receivedAt: now - 50000 },
    { status: "Approved", receiptRequired: true, amount: 900, receivedAt: now - 40000 },
  ];
  const inventoryItems = [{ currentStock: 10, unitCost: 100 }];
  const stockSnapshot = { openingValue: 400, capturedAt: now - 100000 };

  test("uses staff override target and recipe costs with the configured per-order fallback", () => {
    const result = calculateProfitLossData(settings, staff, orders, now, vendorRequirements, inventoryItems, stockSnapshot);

    expect(result.totalFixedCost).toBe(54000);
    expect(result.monthlyStaffSalary).toBe(20000);
    expect(result.dailyBreakEvenTarget).toBe(Math.round((54000 / 0.65) / 30));
    expect(result.manualDailyTarget).toBe(5000);
    expect(result.sales).toEqual({ today: 3000, monthToDate: 3000 });
    expect(result.theoreticalRecipeCostMonthToDate).toBe(950);
    expect(result.actualFoodCostMonthToDate).toBe(950);
    expect(result.projectedFoodCost).toBe(2375);
    expect(result.projectedNet).toBe(-48875);
    expect(result.varianceSinceBaseline).toBe(-350);
  });

  test("uses actual vendor purchases in vendor mode without adding recipe cost again", () => {
    const result = calculateProfitLossData(
      { ...settings, foodCostMode: "vendor" },
      staff,
      orders,
      now,
      vendorRequirements,
      inventoryItems,
      stockSnapshot
    );

    expect(result.vendorSpendMonthToDate).toBe(1200);
    expect(result.actualFoodCostMonthToDate).toBe(1200);
    expect(result.projectedFoodCost).toBe(3000);
    expect(result.projectedNet).toBe(-49500);
  });
});
