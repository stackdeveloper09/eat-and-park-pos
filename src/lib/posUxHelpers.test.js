import { describe, expect, it } from "vitest";
import { buildShareReceiptText, formatItemKitchenNotes } from "./posUxHelpers";

describe("formatItemKitchenNotes", () => {
  it("merges preset chips, custom kitchenNote, and legacy note without duplicates", () => {
    const result = formatItemKitchenNotes({
      selectedKitchenNotes: ["Less Spicy", "No Onion/Garlic"],
      kitchenNote: "Less Spicy · Extra crispy please",
      note: "Extra crispy please · Serve hot",
    });
    expect(result).toBe("Less Spicy · No Onion/Garlic · Extra crispy please · Serve hot");
  });

  it("returns empty string when no notes exist", () => {
    expect(formatItemKitchenNotes({ name: "Mineral Water" })).toBe("");
    expect(formatItemKitchenNotes(null)).toBe("");
  });
});

describe("buildShareReceiptText", () => {
  it("builds an itemized receipt with payment status without altering stored totals", () => {
    const text = buildShareReceiptText({
      id: "o123456789",
      orderType: "dine_in",
      table: 4,
      createdAt: 1734600000000,
      customer: { name: "Amit" },
      items: [
        { name: "Paneer Tikka", portion: "Full", qty: 1, price: 280 },
        { name: "Butter Naan", qty: 2, price: 50 },
      ],
      subtotal: 380,
      discount: 20,
      gst: 18,
      finalTotal: 378,
      paid: true,
      payment: "upi",
    });

    expect(text).toContain("Eat & Park Restaurant");
    expect(text).toContain("Bill #12345678 · Table 4");
    expect(text).toContain("Customer: Amit");
    expect(text).toContain("1x Paneer Tikka (Full) — ₹280");
    expect(text).toContain("2x Butter Naan — ₹100");
    expect(text).toContain("Discount: -₹20");
    expect(text).toContain("GST: ₹18");
    expect(text).toContain("*Total: ₹378*");
    expect(text).toContain("Payment Status: *PAID (UPI)*");
  });

  it("labels unpaid and cancelled statuses clearly", () => {
    expect(buildShareReceiptText({ id: "o1", orderType: "parcel", items: [], finalTotal: 100, paymentStatus: "due" }))
      .toContain("Payment Status: *DUE*");
    expect(buildShareReceiptText({ id: "o2", orderType: "parcel", items: [], finalTotal: 100, status: "cancelled" }))
      .toContain("Payment Status: *CANCELLED*");
  });
});
