import { describe, expect, test } from "vitest";
import { calcBillTotals } from "./billPrint.js";

describe("calcBillTotals", () => {
  const items = [{ price: 3000, qty: 1 }];

  test("keeps the full total due when no advance was received", () => {
    expect(calcBillTotals({ items, gstPct: 5 })).toMatchObject({
      total: 3150,
      advance: 0,
      balance: 3150,
    });
  });

  test("subtracts a string advance from the total", () => {
    expect(calcBillTotals({ items, gstPct: 5, advanceReceived: "2000" })).toMatchObject({
      advance: 2000,
      balance: 1150,
    });
  });

  test("clamps advance received to the total", () => {
    expect(calcBillTotals({ items, gstPct: 5, advanceReceived: 4000 })).toMatchObject({
      advance: 3150,
      balance: 0,
    });
  });

  test("treats invalid and negative advances as zero", () => {
    expect(calcBillTotals({ items, gstPct: 5, advanceReceived: "abc" }).advance).toBe(0);
    expect(calcBillTotals({ items, gstPct: 5, advanceReceived: -5 }).advance).toBe(0);
  });

  test("splits 5 percent GST evenly for a 540 subtotal", () => {
    expect(calcBillTotals({ items: [{ price: 540, qty: 1 }], gstPct: 5 })).toMatchObject({
      cgst: 13.5,
      sgst: 13.5,
      total: 567,
    });
  });

  test("subtracts a settle discount after GST", () => {
    expect(calcBillTotals({ items: [{ price: 577.5, qty: 1 }], settleDiscount: 7.5 }).total).toBe(570);
    expect(calcBillTotals({ items: [{ price: 700, qty: 1 }], settleDiscount: 10 }).total).toBe(690);
  });

  test("clamps a settle discount to the bill total and leaves zero unchanged", () => {
    expect(calcBillTotals({ items: [{ price: 700, qty: 1 }], settleDiscount: 800 }).total).toBe(0);
    expect(calcBillTotals({ items: [{ price: 700, qty: 1 }], settleDiscount: 0 }).total).toBe(700);
  });
});
