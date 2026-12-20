import { describe, expect, it } from "vitest";
import {
  buildVendorAlertDigest,
  computeEffectiveDueDate,
  formatPaymentDisplayStatus,
  generatePaymentInvoiceNumber,
  getVendorCreditStatus,
  getVendorDueStatus,
  isUtrExempt,
  matchesVendorLedgerFilter,
} from "./vendorAlerts";

describe("vendorAlerts", () => {
  it("maps Confirmed payment status to Paid for display while preserving other statuses", () => {
    expect(formatPaymentDisplayStatus("Confirmed")).toBe("Paid");
    expect(formatPaymentDisplayStatus("confirmed")).toBe("Paid");
    expect(formatPaymentDisplayStatus("Awaiting confirmation")).toBe("Awaiting confirmation");
    expect(formatPaymentDisplayStatus("Disputed")).toBe("Disputed");
    expect(formatPaymentDisplayStatus("Approved")).toBe("Approved");
    expect(formatPaymentDisplayStatus("")).toBe("Pending");
  });

  it("exempts cash, adjustment, and internal clearing settlements from UTR", () => {
    expect(isUtrExempt("cash")).toBe(true);
    expect(isUtrExempt("adjustment")).toBe(true);
    expect(isUtrExempt("upi", false)).toBe(false);
    expect(isUtrExempt("bank", false)).toBe(false);
    expect(isUtrExempt("upi", true)).toBe(true);
    expect(isUtrExempt("bank", true)).toBe(true);
  });

  it("generates deterministic payment invoice numbers", () => {
    expect(generatePaymentInvoiceNumber("abc123xyz789", "2026-12-20")).toBe("INV-20261220-XYZ789");
  });

  it("computes due dates from explicit nextDueDate or creditTermDays", () => {
    expect(computeEffectiveDueDate({ id: "v1", nextDueDate: "2026-12-25", creditTermDays: 7 }, [])).toBe("2026-12-25");
    expect(computeEffectiveDueDate(
      { id: "v1", creditTermDays: 10 },
      [{ vendorId: "v1", status: "Received", receivedDate: "2026-12-12" }],
    )).toBe("2026-12-22");
  });

  it("returns overdue, due soon, due today, and settled badges accurately", () => {
    expect(getVendorDueStatus({ id: "v1", nextDueDate: "2026-12-15" }, { today: "2026-12-20", dueAmount: 0 }).status).toBe("settled");
    expect(getVendorDueStatus({ id: "v1", nextDueDate: "2026-12-15" }, { today: "2026-12-20", dueAmount: 500 })).toMatchObject({
      status: "overdue",
      label: "Overdue by 5 days",
      alertLevel: "critical",
    });
    expect(getVendorDueStatus({ id: "v1", nextDueDate: "2026-12-22" }, { today: "2026-12-20", dueAmount: 500 })).toMatchObject({
      status: "due",
      label: "Due in 2 days",
      alertLevel: "warning",
    });
    expect(getVendorDueStatus({ id: "v1", nextDueDate: "2026-12-20" }, { today: "2026-12-20", dueAmount: 500 })).toMatchObject({
      status: "due",
      label: "Due today",
      alertLevel: "warning",
    });
  });

  it("calculates credit limit exposure and projected purchase order alerts", () => {
    expect(getVendorCreditStatus(8500, 10000)).toMatchObject({
      level: "danger",
      label: "Credit Limit 85% Reached",
      remaining: 1500,
    });
    expect(getVendorCreditStatus(9000, 10000, 2000)).toMatchObject({
      level: "exceeded",
      label: "Credit Limit Exceeded (Projected 110%)",
      remaining: -1000,
    });
    expect(getVendorCreditStatus(500, 0).hasLimit).toBe(false);
  });

  it("filters vendor ledger rows by status chips and quick search", () => {
    const overdueDue = { status: "overdue", label: "Overdue by 5 days" };
    const settledDue = { status: "settled", label: "Settled" };
    const vendorA = { id: "v1", name: "Arpit Kirana", phone: "9876543210", category: "Grocery", active: true, due: 1200 };
    const vendorB = { id: "v2", name: "Maharaja Bread", phone: "9123456789", category: "Bakery", active: true, due: 0 };

    expect(matchesVendorLedgerFilter(vendorA, { statusFilter: "Overdue", dueStatus: overdueDue })).toBe(true);
    expect(matchesVendorLedgerFilter(vendorB, { statusFilter: "Overdue", dueStatus: settledDue })).toBe(false);
    expect(matchesVendorLedgerFilter(vendorB, { statusFilter: "Settled", dueStatus: settledDue })).toBe(true);
    expect(matchesVendorLedgerFilter(vendorA, { statusFilter: "All", search: "98765", dueStatus: overdueDue })).toBe(true);
    expect(matchesVendorLedgerFilter(vendorA, { statusFilter: "All", search: "overdue", dueStatus: overdueDue })).toBe(true);
  });

  it("builds due and credit alert digests", () => {
    const alerts = buildVendorAlertDigest([
      { id: "v1", name: "Arpit Kirana", due: 9000, creditLimit: 10000, nextDueDate: "2026-12-18" },
      { id: "v2", name: "Safe Vendor", due: 0, creditLimit: 5000, nextDueDate: "2026-12-18" },
    ], { today: "2026-12-20" });
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.kind)).toEqual(["due", "credit"]);
  });
});
