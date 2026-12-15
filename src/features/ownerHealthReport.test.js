import { describe, expect, it } from "vitest";
import { buildOwnerHealthReport, readDailyBreakEvenTarget } from "./ownerHealthReport";

describe("owner health report", () => {
  it("builds the six-line day close summary and structured digest", () => {
    const report = buildOwnerHealthReport({
      date: "2026-12-15",
      orders: [
        { id: "paid-1", createdAt: new Date(2026, 11, 15, 13).getTime(), paid: true, payment: "split", finalTotal: 120, paymentSplit: { cash: 70, online: 50 } },
        { id: "due-1", createdAt: new Date(2026, 11, 15, 13).getTime(), paid: false, paymentStatus: "due", finalTotal: 30, amountDue: 30 },
      ],
      expenses: [{ date: "2026-12-15", amount: 25, mode: "cash" }],
      breakEvenTarget: 200,
      openingCash: 20,
      countedCash: 60,
      cashOut: 10,
      lowStockCount: 2,
      auditRows: [
        { action: "order_edited", orderId: "paid-1", beforePaymentStatus: "paid", at: new Date(2026, 11, 15, 14).getTime() },
        { action: "item_void_after_kot", at: new Date(2026, 11, 15, 14).getTime() },
      ],
      generatedAt: 123,
      generatedBy: "owner-1",
    });

    expect(report.message.split("\n")).toHaveLength(6);
    expect(report.sales).toEqual({ total: 150, cash: 70, upi: 50, due: 30 });
    expect(report.breakEven).toEqual({ target: 200, hit: false, shortBy: 50 });
    expect(report.expenses.total).toBe(25);
    expect(report.netProfit).toBe(125);
    expect(report.drawer).toMatchObject({ systemCash: 65, countedCash: 60, cashOut: 10, variance: -5 });
    expect(report.risk).toEqual({ adminPostPaidOrderEdits: 1, cancelledOrVoidItems: 1, lowStockKitchenItems: 2 });
  });

  it("reads the same fixed-cost and payroll values used by the break-even panel", () => {
    const values = new Map([
      ["eatpark_owner_monthly_fixed_cost", JSON.stringify("30000")],
      ["eatpark_owner_daily_payroll", JSON.stringify("1500")],
    ]);
    expect(readDailyBreakEvenTarget({ getItem: key => values.get(key) ?? null })).toBe(2500);
  });
});
