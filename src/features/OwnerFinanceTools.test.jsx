import { describe, expect, it } from "vitest";
import { cashReconciliation, dayCloseFigures } from "./dayCloseMath";

describe("Day Close calculations", () => {
  const day = "2026-12-10";
  const dayTimestamp = new Date(2026, 11, 10, 12).getTime();

  it("matches the requested System Cash and Fark example", () => {
    const figures = { sales: { cash: 5308 }, cashKharcha: 600 };
    expect(cashReconciliation(figures, 200, 5100, 4900)).toEqual({
      opening: 200,
      counted: 5100,
      systemCash: 4908,
      fark: 192,
      remainingCash: 200,
    });
  });

  it("uses only cash expenses for System Cash and computes Fark and carryover", () => {
    const figures = dayCloseFigures([
      { createdAt: dayTimestamp, finalTotal: 100, paid: true, payment: "cash" },
      { createdAt: dayTimestamp, finalTotal: 200, paid: true, payment: "upi" },
      { createdAt: dayTimestamp, finalTotal: 50, paid: true, payment: "card" },
      {
        createdAt: dayTimestamp,
        finalTotal: 200,
        paid: false,
        paymentStatus: "partial",
        amountPaid: 50,
        amountDue: 150,
        duePaymentMode: "cash",
      },
    ], [
      { date: day, amount: 25, mode: "cash" },
      { date: day, amount: 40, mode: "upi" },
      { date: "2026-12-09", amount: 900, mode: "cash" },
    ], day);

    expect(figures.sales).toMatchObject({ cash: 150, upi: 200, card: 50, due: 150, bikri: 550 });
    expect(figures.cashKharcha).toBe(25);
    expect(figures.upiKharcha).toBe(40);
    expect(figures.totalKharcha).toBe(65);

    expect(cashReconciliation(figures, 300, 420, 100)).toEqual({
      opening: 300,
      counted: 420,
      systemCash: 425,
      fark: -5,
      remainingCash: 320,
    });
  });

  it("uses System Cash for carryover when counted cash is blank", () => {
    const figures = dayCloseFigures([], [{ date: day, amount: 20, mode: "upi" }], day);
    expect(cashReconciliation(figures, 100, "", 25)).toEqual({
      opening: 100,
      counted: null,
      systemCash: 100,
      fark: null,
      remainingCash: 75,
    });
  });

  it("uses System Cash for carryover when counted cash is zero", () => {
    const figures = dayCloseFigures([], [], day);
    expect(cashReconciliation(figures, 100, 0, 25)).toEqual({
      opening: 100,
      counted: 0,
      systemCash: 100,
      fark: -100,
      remainingCash: 75,
    });
  });

  it("splits split-tender sales into their cash and UPI amounts", () => {
    const figures = dayCloseFigures([{
      createdAt: dayTimestamp,
      finalTotal: 100,
      paid: true,
      payment: "split",
      paymentSplit: { cash: 60, online: 40 },
    }], [], day);
    expect(figures.sales).toMatchObject({ cash: 60, upi: 40, card: 0, due: 0, bikri: 100 });
  });

  it("counts a late payment by its live payment-event date", () => {
    const figures = dayCloseFigures([{
      createdAt: new Date(2026, 11, 9, 12).getTime(),
      finalTotal: 100,
      paid: false,
      paymentStatus: "due",
      partyId: "party-1",
      amountDue: 75,
      partyPaymentEvents: [{ amount: 25, mode: "cash", createdAt: dayTimestamp }],
    }], [], day);

    expect(figures.sales).toMatchObject({ cash: 25, upi: 0, card: 0, due: 0, bikri: 25 });
  });
});
