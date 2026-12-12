import { describe, expect, test, vi } from "vitest";

vi.mock("../firebase", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  doc: vi.fn(() => ({})),
  onSnapshot: vi.fn(),
  runTransaction: vi.fn(),
  setDoc: vi.fn(),
}));

import { calculateProfitLossData, getAccountingCycle, getOrderSalesBreakdown } from "./profitLossData";

describe("Profit & Loss calculations", () => {
  const now = new Date("2026-12-12T12:00:00+05:30").getTime();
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
  const stockSnapshots = {
    "2026-11-13": { openingValue: 400, capturedAt: now - 100000 },
  };

  test("uses the current 13th-to-12th cycle for sales, targets, and recipe costs", () => {
    const result = calculateProfitLossData(settings, staff, orders, now, vendorRequirements, inventoryItems, stockSnapshots);

    expect(result.totalFixedCost).toBe(54000);
    expect(result.monthlyStaffSalary).toBe(20000);
    expect(result.dailyBreakEvenTarget).toBe(Math.round((54000 / 0.65) / 30));
    expect(result.manualDailyTarget).toBe(5000);
    expect(result.cycle).toMatchObject({
      startKey: "2026-11-13",
      endKey: "2026-12-12",
      totalCycleDays: 30,
      daysElapsed: 30,
      remainingDays: 0,
    });
    expect(result.sales).toEqual({
      today: 3000,
      netToday: 3000,
      cycleToDate: 3000,
      grossCycleToDate: 3000,
      monthToDate: 3000,
    });
    expect(result.theoreticalRecipeCostCycleToDate).toBe(950);
    expect(result.actualFoodCostCycleToDate).toBe(950);
    expect(result.projectedCycleSales).toBe(3000);
    expect(result.projectedFoodCost).toBe(950);
    expect(result.projectedNet).toBe(-51950);
    expect(result.varianceSinceBaseline).toBe(-350);
  });

  test("uses cycle vendor purchases in vendor mode without adding recipe cost again", () => {
    const result = calculateProfitLossData(
      { ...settings, foodCostMode: "vendor" },
      staff,
      orders,
      now,
      vendorRequirements,
      inventoryItems,
      stockSnapshots
    );

    expect(result.vendorSpendCycleToDate).toBe(1200);
    expect(result.actualFoodCostCycleToDate).toBe(1200);
    expect(result.projectedFoodCost).toBe(1200);
    expect(result.projectedNet).toBe(-52200);
  });

  test("selects the correct cycle boundaries and inclusive elapsed days", () => {
    const beforeCycle = getAccountingCycle(new Date("2026-12-12T10:00:00+05:30").getTime());
    const onCycleStart = getAccountingCycle(new Date("2026-12-13T00:00:00+05:30").getTime());
    const previous = getAccountingCycle(new Date("2026-12-13T00:00:00+05:30").getTime(), -1);

    expect(beforeCycle).toMatchObject({
      startKey: "2026-11-13",
      endKey: "2026-12-12",
      totalCycleDays: 30,
      daysElapsed: 30,
      remainingDays: 0,
    });
    expect(onCycleStart).toMatchObject({
      startKey: "2026-12-13",
      endKey: "2027-01-12",
      totalCycleDays: 31,
      daysElapsed: 1,
      remainingDays: 30,
    });
    expect(previous).toMatchObject({
      startKey: "2026-11-13",
      endKey: "2026-12-12",
      daysElapsed: 30,
      remainingDays: 0,
    });
  });

  test("includes orders on the cycle start but excludes the next cycle and future orders", () => {
    const cycle = getAccountingCycle(now);
    const result = calculateProfitLossData(
      settings,
      staff,
      [
        { createdAt: cycle.startAt, finalTotal: 111 },
        { createdAt: cycle.startAt - 1, finalTotal: 222 },
        { createdAt: now + 1000, finalTotal: 333 },
        { createdAt: cycle.endAtExclusive, finalTotal: 444 },
      ],
      now
    );

    expect(result.sales.cycleToDate).toBe(111);
  });

  test("tracks approved staff advances, confirmed vendor payments, and other cash outflows", () => {
    const result = calculateProfitLossData(
      settings,
      staff,
      orders,
      now,
      vendorRequirements,
      inventoryItems,
      stockSnapshots,
      0,
      [
        { status: "Approved", amount: 300, date: "2026-11-20" },
        { status: "Pending", amount: 800, date: "2026-11-21" },
        { status: "Approved", amount: 999, date: "2026-12-13" },
      ],
      [{ status: "approved", amount: 100, date: "2026-12-02" }],
      [
        { id: "confirmed", amount: 500, date: "2026-11-25" },
        { id: "awaiting", amount: 700, date: "2026-12-01", status: "Awaiting Vendor Confirmation", paymentRequestId: "req" },
        { id: "next-cycle", amount: 1000, date: "2026-12-13" },
      ],
      [{ id: "req", confirmationRequired: true, status: "Pending" }],
      [
        { category: "Groceries", amount: 50, date: "2026-11-27", mode: "cash" },
        { category: "Vendor Payment", amount: 500, date: "2026-11-25", sourceId: "vendor-payment-confirmed" },
        { category: "Rent", amount: 10000, date: "2026-11-25", mode: "cash" },
        { category: "Groceries", amount: 200, date: "2026-11-26", mode: "credit" },
        { category: "Groceries", amount: 70, date: "2026-12-13", mode: "cash" },
      ]
    );

    expect(result.staffAdvancesPaid).toBe(400);
    expect(result.remainingStaffSalaryPayable).toBe(19600);
    expect(result.vendorSpendCyclePayments).toBe(500);
    expect(result.fixedExpensesEstimated).toBe(34000);
    expect(result.otherCashExpenses).toBe(50);
    expect(result.actualCashBalance).toBe(-31950);
    expect(result.projectedNet).toBe(-51950);
  });

  test("calculates net sales after discounts, GST, and configurable platform commission", () => {
    const breakdown = getOrderSalesBreakdown({
      subtotal: 10000,
      billDiscount: 500,
      gstAmount: 475,
      finalTotal: 9975,
      source: "Swiggy",
    }, 2);

    expect(breakdown).toEqual({
      grossSales: 10475,
      discounts: 500,
      gstCollected: 475,
      onlineCommission: 190,
      netSales: 9310,
    });
    expect(getOrderSalesBreakdown({ finalTotal: 1000 }, 10).netSales).toBe(1000);
    expect(getOrderSalesBreakdown({
      subtotal: 1000,
      discount: 10,
      gstRate: 5,
      finalTotal: 945,
    })).toMatchObject({
      grossSales: 1045,
      discounts: 100,
      gstCollected: 45,
      netSales: 900,
    });
    expect(getOrderSalesBreakdown({ finalTotal: 945, discount: 10, gstRate: 5 }).netSales).toBe(900);
  });

  test("uses net sales for projections and counts cycle operating costs and local market purchases", () => {
    const cycleOperatingExpenses = [
      { id: "gas", category: "Gas / Coyla", amount: 100, date: "2026-12-01", createdAt: now - 1000 },
      { id: "market", category: "Local Sabzi / Bazar (Cash)", amount: 200, date: "2026-12-02", createdAt: now - 1000 },
      { id: "future", category: "Repair", amount: 9999, date: "2026-12-13", createdAt: now + 1000 },
    ];
    const result = calculateProfitLossData(
      { ...settings, onlineCommissionPercent: 2, foodCostMode: "vendor" },
      staff,
      [{
        createdAt: now - 60000,
        subtotal: 10000,
        billDiscount: 500,
        gstAmount: 475,
        finalTotal: 9975,
        source: "Swiggy",
      }],
      now,
      [{ status: "Received", vendorId: "vendor-1", receivedAmount: 800, receivedAt: now - 50000 }],
      [],
      null,
      0,
      [],
      [],
      [],
      [],
      [],
      [{ id: "vendor-1", openingDue: 100 }],
      cycleOperatingExpenses
    );

    expect(result.orderSales).toMatchObject({
      grossSales: 10475,
      discounts: 500,
      gstCollected: 475,
      onlineCommission: 190,
      netSales: 9310,
    });
    expect(result.sales.cycleToDate).toBe(9310);
    expect(result.vendorSpendCycleToDate).toBe(800);
    expect(result.localMarketSpend).toBe(200);
    expect(result.rawMaterialSpendCycleToDate).toBe(1000);
    expect(result.actualFoodCostCycleToDate).toBe(1000);
    expect(result.operatingExpensesCycleToDate).toBe(300);
    expect(result.nonFoodOperatingExpensesCycleToDate).toBe(100);
    expect(result.pendingVendorUdhaari).toBe(900);
    expect(result.projectedNet).toBe(9310 - 1000 - 54000 - 100);
  });

  test("values Saman stock from unit cost and flags stocked items with missing rates", () => {
    const result = calculateProfitLossData(
      settings,
      staff,
      [],
      now,
      [],
      [{ currentStock: 10, unitCost: 500 }],
      null,
      0,
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [
        { id: "priced", currentStock: 4, unitCost: 25 },
        { id: "unpriced", currentStock: 3, unitCost: 0 },
      ]
    );

    expect(result.currentInventoryValue).toBe(100);
    expect(result.unpricedSamanCount).toBe(1);
  });

  test("scales fixed and operating costs to the selected cycle length", () => {
    const cycleStart = new Date("2026-12-13T00:00:00+05:30").getTime();
    const result = calculateProfitLossData(settings, staff, [], cycleStart);

    expect(result.cycle.totalCycleDays).toBe(31);
    expect(result.cycleFixedCost).toBe(54000 * 31 / 30);
    expect(result.projectedNet).toBe(-54000 * 31 / 30);
  });
});
