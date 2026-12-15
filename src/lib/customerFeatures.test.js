import { describe, expect, it } from "vitest";
import {
  customerDueOrdersByPhone,
  customerDueSettlementPatch,
  normalizeCustomerPhone,
} from "./customerFeatures";

describe("customer features", () => {
  it("normalizes Indian phone numbers and rejects values without ten digits", () => {
    expect(normalizeCustomerPhone("+91 98765 43210")).toBe("9876543210");
    expect(normalizeCustomerPhone("12345")).toBe("");
  });

  it("groups only active non-party customer dues by phone in oldest-first order", () => {
    const grouped = customerDueOrdersByPhone([
      { id: "new", duePhone: "9876543210", createdAt: 20, paymentStatus: "due", amountDue: 30 },
      { id: "old", customer: { phone: "+91 9876543210" }, createdAt: 10, paymentStatus: "partial", amountDue: 20 },
      { id: "party", duePhone: "9876543210", paymentStatus: "due", amountDue: 10, partyId: "party" },
      { id: "paid", duePhone: "9876543210", paymentStatus: "paid", paid: true, finalTotal: 10 },
    ]);

    expect(grouped.get("9876543210").map(order => order.id)).toEqual(["old", "new"]);
  });

  it("adds a cash or UPI collection to existing tenders and clears the due", () => {
    const patch = customerDueSettlementPatch({
      amountPaid: 25,
      amountDue: 75,
      duePaymentSplit: { cash: 10, online: 15, card: 0 },
      settlementAmount: 0,
    }, "upi", 123, "staff-1");

    expect(patch).toMatchObject({
      paid: true,
      paymentStatus: "paid",
      paidAt: 123,
      paidBy: "staff-1",
      amountPaid: 100,
      amountDue: 0,
      dueAmount: 0,
      duePaymentMode: "split",
      settlementPaymentMode: "upi",
      settlementAmount: 75,
      paymentSplit: { cash: 10, online: 15, card: 0 },
      duePaymentSplit: { cash: 10, online: 90, card: 0 },
    });
  });
});
