import { describe, expect, test } from "vitest";
import { buildVendorLedger, calculateVendorDue } from "./vendorLedger";

describe("vendor ledger", () => {
  const data = {
    openingDue: 500,
    expenses: [{ id: "legacy", mode: "credit", amount: 100, date: "2026-01-01" }],
    requirements: [
      { id: "approved", status: "Approved", amount: 300, date: "2026-01-02" },
      { id: "pending", status: "Pending", amount: 900, date: "2026-01-03" },
    ],
    payments: [{ id: "payment", amount: 250, date: "2026-01-04" }],
  };

  test("preserves opening and legacy credit while counting only approved requirements", () => {
    expect(calculateVendorDue(data)).toBe(650);
  });

  test("returns date-wise running balances starting from the carried-forward opening due", () => {
    expect(buildVendorLedger(data).map(({ balance }) => balance)).toEqual([600, 900, 650]);
  });

  test.each([
    ["Approved", 500],
    ["Confirmed", 350],
    ["Disputed", 500],
  ])("vendor payment request %s changes due to %i", (status, expectedDue) => {
    const request = {
      id: "request",
      status,
      confirmationRequired: true,
    };
    const payment = {
      id: "request-payment",
      paymentRequestId: request.id,
      status: "Awaiting Vendor Confirmation",
      amount: 150,
    };

    expect(calculateVendorDue({
      openingDue: 500,
      payments: [payment],
      paymentRequests: [request],
    })).toBe(expectedDue);
  });

  test("treats old approved payments without confirmation metadata as confirmed", () => {
    expect(calculateVendorDue({
      openingDue: 500,
      payments: [
        { amount: 100 },
        { amount: 50, status: "Approved" },
      ],
      paymentRequests: [{ id: "old-request", status: "Approved" }],
    })).toBe(350);
  });

  test("ledger keeps the balance unchanged while an approved payment awaits confirmation", () => {
    const ledger = buildVendorLedger({
      openingDue: 500,
      payments: [{
        id: "request-payment",
        paymentRequestId: "request",
        status: "Awaiting Vendor Confirmation",
        amount: 150,
        date: "2026-01-05",
      }],
      paymentRequests: [{
        id: "request",
        status: "Approved",
        confirmationRequired: true,
      }],
    });

    expect(ledger[0]).toMatchObject({
      paymentStatus: "Awaiting confirmation",
      delta: 0,
      balance: 500,
    });
  });
});
