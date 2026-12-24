import { describe, expect, test } from "vitest";
import {
  buildRentRecordId,
  buildRentWhatsAppMessage,
  buildRentWhatsAppUrl,
  calculateRentSummary,
  formatMonthYearLabel,
  resolveRentRecordForMonth,
  sanitizeIndianPhone10,
  shiftMonthKey,
} from "./rentManagement";

describe("rentManagement helpers", () => {
  test("creates deterministic rent record IDs to prevent duplicate month entries", () => {
    expect(buildRentRecordId("propGirja", "2026-12")).toBe("propGirja_2026-12");
    expect(buildRentRecordId("propGirja", "2026-11")).toBe("propGirja_2026-11");
    expect(buildRentRecordId("prop/123", "2026-12")).toBe("prop123_2026-12");
    expect(buildRentRecordId("", "2026-12")).toBe("");
    expect(buildRentRecordId("propGirja", "2026-13")).toBe("");
  });

  test("calculates totals, balances, and derived statuses safely", () => {
    expect(calculateRentSummary({ rentAmount: 25000, extraCharges: 3500, paidAmount: 0 })).toEqual({
      rentAmount: 25000,
      extraCharges: 3500,
      totalDue: 28500,
      paidAmount: 0,
      balanceDue: 28500,
      status: "Pending",
    });

    expect(calculateRentSummary({ rentAmount: 25000, extraCharges: 3500, paidAmount: 10000 })).toEqual({
      rentAmount: 25000,
      extraCharges: 3500,
      totalDue: 28500,
      paidAmount: 10000,
      balanceDue: 18500,
      status: "Partial",
    });

    expect(calculateRentSummary({ rentAmount: 25000, extraCharges: 3500, paidAmount: 28500 })).toEqual({
      rentAmount: 25000,
      extraCharges: 3500,
      totalDue: 28500,
      paidAmount: 28500,
      balanceDue: 0,
      status: "Paid",
    });

    expect(calculateRentSummary({
      rentAmount: 25000,
      extraCharges: 0,
      paidAmount: 20000,
      statusOverride: "Paid",
    }).status).toBe("Paid");
  });

  test("defaults optional fields safely when no saved record exists for a month", () => {
    const entry = resolveRentRecordForMonth(
      {
        id: "outlet1",
        outletName: "Girja More Outlet",
        landlordName: "Rajesh Sharma",
        phone: "9876543210",
        monthlyRent: 30000,
      },
      null,
      "2026-12",
    );

    expect(entry.id).toBe("outlet1_2026-12");
    expect(entry.extraCharges).toBe(0);
    expect(entry.paidAmount).toBe(0);
    expect(entry.balanceDue).toBe(30000);
    expect(entry.status).toBe("Pending");
    expect(entry.paymentMode).toBe("Cash");
    expect(entry.hasSavedRecord).toBe(false);
  });

  test("sanitizes Indian 10-digit mobile numbers and formats wa.me link with +91", () => {
    expect(sanitizeIndianPhone10("9876543210")).toBe("9876543210");
    expect(sanitizeIndianPhone10("+91 98765-43210")).toBe("9876543210");
    expect(sanitizeIndianPhone10("09876543210")).toBe("9876543210");
    expect(sanitizeIndianPhone10("12345")).toBe("");
    expect(sanitizeIndianPhone10("5123456789")).toBe("");

    const entry = {
      outletName: "Bihiya Outlet",
      landlordName: "Suresh Singh",
      month: "2026-12",
      rentAmount: 20000,
      extraCharges: 2000,
      totalDue: 22000,
      paidAmount: 22000,
      balanceDue: 0,
      paymentMode: "UPI",
      paymentDate: "2026-12-05",
      status: "Paid",
      note: "December rent settled",
    };

    const url = buildRentWhatsAppUrl("9876543210", entry);
    expect(url.startsWith("https://wa.me/919876543210?text=")).toBe(true);
    expect(buildRentWhatsAppUrl("invalid", entry)).toBe("");

    const message = buildRentWhatsAppMessage(entry);
    expect(message).toContain("Eat & Park Restaurant");
    expect(message).toContain("Bihiya Outlet");
    expect(message).toContain("December 2026");
    expect(message).toContain("UPI");
    expect(message).toContain("PAID");
    expect(message).toContain("December rent settled");
  });

  test("shifts and formats month keys accurately across year boundaries", () => {
    expect(shiftMonthKey("2026-01", -1)).toBe("2025-12");
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
    expect(formatMonthYearLabel("2026-12")).toBe("December 2026");
    expect(formatMonthYearLabel("2026-11")).toBe("November 2026");
  });
});
