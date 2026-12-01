import { describe, expect, test } from "vitest";
import { calculateAdvancePayment, calculateGstOnCashDiscountedTaxable, calculateSplitTarget, collectedAmount, outstandingDue, partialPayment, paymentBreakdown, splitPayment } from "./billing.js";

describe("calculateAdvancePayment", () => {
  test.each([
    [100, "", { advanceReceived: 0, balance: 100, valid: true }],
    [100, "0", { advanceReceived: 0, balance: 100, valid: true }],
    [100, 100, { advanceReceived: 100, balance: 0, valid: true }],
    [100, "12.345", { advanceReceived: 12.35, balance: 87.65, valid: true }],
    [100, -1, { advanceReceived: 0, balance: 100, valid: false }],
    [100, 101, { advanceReceived: 100, balance: 0, valid: false }],
    [100, "not money", { advanceReceived: 0, balance: 100, valid: false }],
  ])("normalizes total %s and input %s", (total, input, expected) => {
    expect(calculateAdvancePayment(total, input)).toEqual(expected);
  });

});

describe("calculateGstOnCashDiscountedTaxable", () => {
  test("applies the cash discount before rounding GST", () => {
    expect(calculateGstOnCashDiscountedTaxable(110, 1, 5)).toBe(5);
    expect(calculateGstOnCashDiscountedTaxable(110, 0, 5)).toBe(6);
  });
});

describe("outstandingDue", () => {
  test("uses the remaining balance when a partial payment was recorded", () => {
    expect(outstandingDue({ finalTotal: 7509, amountPaid: 6000, amountDue: 1509 })).toBe(1509);
  });

  test("falls back to the full bill for older due records without a balance", () => {
    expect(outstandingDue({ finalTotal: 7509 })).toBe(7509);
  });

  test("does not return a negative due balance", () => {
    expect(outstandingDue({ finalTotal: 7509, amountDue: -1 })).toBe(0);
  });
});

describe("collectedAmount", () => {
  test("counts money collected against a remaining due balance", () => {
    expect(collectedAmount({ finalTotal: 7509, amountPaid: 6000, amountDue: 1509, paymentStatus: "due" })).toBe(6000);
  });

  test("counts partial payments as collected", () => {
    expect(collectedAmount({ finalTotal: 100, amountPaid: 25, paymentStatus: "partial" })).toBe(25);
  });

  test("counts fully paid bills and ignores unpaid or cancelled bills", () => {
    expect(collectedAmount({ finalTotal: 7509, paid: true })).toBe(7509);
    expect(collectedAmount({ finalTotal: 7509, paid: false, paymentStatus: "pending" })).toBe(0);
    expect(collectedAmount({ finalTotal: 7509, amountPaid: 6000, paymentStatus: "due", status: "cancelled" })).toBe(0);
  });
});

describe("splitPayment", () => {
  test.each([
    [425, 0, null, 425],
    [425, 120, null, 120],
    [425, 0, 305, 305],
  ])("targets full bill, advance, or remaining balance", (total, advance, remaining, expected) => {
    expect(calculateSplitTarget(total, advance, remaining)).toBe(expected);
    const split = splitPayment(expected, 50);
    expect(split.cash + split.online).toBe(expected);
  });

  test("assigns the full amount to cash by default", () => {
    expect(splitPayment(425, 425)).toEqual({ cash: 425, online: 0 });
  });

  test("calculates online remainder so both tenders equal the bill", () => {
    expect(splitPayment(425, 200)).toEqual({ cash: 200, online: 225 });
  });

  test("split tenders target the advance rather than the full total", () => {
    const advance = calculateAdvancePayment(425, 120).advanceReceived;
    const splitTarget = advance > 0 ? advance : 425;
    const split = splitPayment(splitTarget, 50);
    expect(split.cash + split.online).toBe(advance);
    expect(split).toEqual({ cash: 50, online: 70 });
  });

  test("clamps cash to the amount due", () => {
    expect(splitPayment(425, 500)).toEqual({ cash: 425, online: 0 });
    expect(splitPayment(425, -10)).toEqual({ cash: 0, online: 425 });
  });

  test("allocates split tenders in reports", () => {
    expect(paymentBreakdown({ finalTotal: 425, payment: "split", paymentSplit: { cash: 200, online: 225 } }))
      .toEqual({ cash: 200, upi: 225, card: 0, split: 0 });
  });

  test("keeps historical split payments with missing detail visible", () => {
    expect(paymentBreakdown({ finalTotal: 425, payment: "split", paymentSplit: { cash: 0, online: 0 } }))
      .toEqual({ cash: 0, upi: 0, card: 0, split: 425 });
  });

  test("assigns regular payment totals to their method", () => {
    expect(paymentBreakdown({ finalTotal: 425, payment: "cash" }))
      .toEqual({ cash: 425, upi: 0, card: 0, split: 0 });
  });

  test("attributes an advance and later settlement to their own modes and dates", () => {
    const day1 = Date.UTC(2026, 10, 30);
    const day2 = day1 + 86400000;
    const order = {
      amountPaid: 100,
      paymentEvents: [
        { kind: "advance", amount: 40, mode: "cash", at: day1 + 1000 },
        { kind: "settlement", amount: 60, mode: "upi", at: day2 + 1000 },
      ],
    };
    expect(paymentBreakdown(order, { start: day1, end: day2 }))
      .toEqual({ cash: 40, upi: 0, card: 0, split: 0 });
    expect(paymentBreakdown(order, { start: day2, end: day2 + 86400000 }))
      .toEqual({ cash: 0, upi: 60, card: 0, split: 0 });
    expect(paymentBreakdown(order)).toEqual({ cash: 40, upi: 60, card: 0, split: 0 });
  });
});

describe("partialPayment", () => {
  test("leaves only the unpaid balance due after a partial collection", () => {
    expect(partialPayment(7509, 6000, 0)).toEqual({
      cash: 6000,
      online: 0,
      received: 6000,
      due: 1509,
    });
  });
});
