import { describe, expect, test } from "vitest";
import {
  buildVendorLedger,
  calculateVendorDue,
  calculateVendorExpectedDue,
  calculateVendorLedgerSummary,
  calculateVendorReceivedStockTotal,
  openingBalanceForLedgerSlice,
} from "./vendorLedger";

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

  test("preserves legacy approved requirements as received stock", () => {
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

  test("new approved stock affects expected due, not actual due", () => {
    const requirements = [{
      id: "new-approved",
      status: "Approved",
      receiptRequired: true,
      amount: 400,
      date: "2026-01-06",
    }];

    expect(calculateVendorDue({ openingDue: 500, requirements })).toBe(500);
    expect(calculateVendorExpectedDue(requirements)).toBe(400);
    expect(buildVendorLedger({ openingDue: 500, requirements })).toEqual([]);
  });

  test.each([
    ["Partial", 120, 280],
    ["Received", 400, 0],
  ])("%s stock adds only its received amount to due", (status, receivedAmount, expectedDue) => {
    const requirements = [{
      id: "received-stock",
      status,
      receiptRequired: true,
      amount: 400,
      receivedAmount,
      receivedItems: [{ name: "Rice", quantity: 2, unit: "kg", unitPrice: 60, total: 120 }],
      date: "2026-01-06",
    }];

    expect(calculateVendorDue({ openingDue: 500, requirements })).toBe(500 + receivedAmount);
    expect(calculateVendorExpectedDue(requirements)).toBe(expectedDue);
    expect(buildVendorLedger({ openingDue: 500, requirements }).map(({ delta, balance }) => ({
      delta,
      balance,
    }))).toEqual([{ delta: receivedAmount, balance: 500 + receivedAmount }]);
  });

  test("calculates received stock from received quantity times its agreed rate without a bill amount", () => {
    expect(calculateVendorDue({
      requirements: [{
        status: "Received",
        receiptRequired: true,
        receivedItems: [{ name: "Rice", quantity: 3, unitPrice: 50 }],
      }],
    })).toBe(150);
  });

  test("legacy Approved stock without receipt tracking still increases due", () => {
    expect(calculateVendorDue({
      openingDue: 500,
      requirements: [{ id: "legacy-approved", status: "Approved", amount: 200 }],
    })).toBe(700);
    expect(calculateVendorDue({
      requirements: [{
        status: "Approved",
        items: [{ quantity: 3, unitPrice: 50 }],
      }],
    })).toBe(150);
    expect(calculateVendorExpectedDue([
      { status: "Approved", amount: 200 },
    ])).toBe(0);
  });

  test("ledger range totals received stock and confirmed payments with due at range end", () => {
    const summary = calculateVendorLedgerSummary({
      openingDue: 100,
      expenses: [
        { mode: "credit", amount: 50, date: "2026-10-31" },
        { mode: "credit", amount: 25, date: "2026-11-10" },
      ],
      requirements: [
        { status: "Received", receivedAmount: 80, receivedDate: "2026-11-12" },
        { status: "Received", receivedAmount: 40, receivedDate: "2026-12-01" },
      ],
      payments: [
        { amount: 30, date: "2026-11-15" },
        { amount: 20, date: "2026-11-16", paymentRequestId: "pending" },
      ],
      paymentRequests: [{ id: "pending", confirmationRequired: true, status: "Approved" }],
      from: "2026-11-01",
      to: "2026-11-30",
    });

    expect(summary).toEqual({ received: 80, paid: 30, due: 225 });
  });

  test("derives exact opening balance before any filtered ledger slice", () => {
    const full = buildVendorLedger(data);
    expect(openingBalanceForLedgerSlice(full, 500)).toBe(500);
    expect(openingBalanceForLedgerSlice(full.slice(1), 500)).toBe(600);
    expect(openingBalanceForLedgerSlice([], 500)).toBe(500);
  });

  test("vendor-initiated direct stock requests affect ledger only when approved", () => {
    const serverTs = { seconds: 1766700000, toMillis: () => 1766700000 * 1000 };
    const requirements = [
      {
        id: "direct-pending",
        status: "pending_approval",
        initiatedBy: "vendor",
        receiptRequired: false,
        amount: 600,
        createdAt: serverTs,
      },
      {
        id: "direct-rejected",
        status: "rejected",
        initiatedBy: "vendor",
        receiptRequired: false,
        amount: 400,
        createdAt: serverTs,
      },
      {
        id: "direct-approved",
        status: "approved",
        initiatedBy: "vendor",
        receiptRequired: false,
        amount: 950,
        receivedAmount: 950,
        date: "2026-12-27",
        createdAt: serverTs,
      },
    ];
    expect(calculateVendorExpectedDue(requirements)).toBe(0);
    expect(calculateVendorReceivedStockTotal(requirements)).toBe(950);
    expect(calculateVendorDue({ requirements })).toBe(950);
    const ledger = buildVendorLedger({ requirements });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].id).toBe("direct-approved");
    expect(ledger[0].balance).toBe(950);
  });
});
