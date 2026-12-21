import { describe, expect, it } from "vitest";
import {
  buildWhatsAppBillUrl,
  cleanIndianWhatsAppNumber,
  formatWhatsAppBillText,
} from "./whatsappBill";

describe("cleanIndianWhatsAppNumber", () => {
  it("strips spaces, hyphens, and leading +91 or 0", () => {
    expect(cleanIndianWhatsAppNumber("+91 98765-43210")).toEqual({
      digits: "9876543210",
      valid: true,
      error: "",
    });
    expect(cleanIndianWhatsAppNumber("098765 43210")).toEqual({
      digits: "9876543210",
      valid: true,
      error: "",
    });
    expect(cleanIndianWhatsAppNumber("919876543210").valid).toBe(true);
  });

  it("rejects invalid or incomplete numbers", () => {
    expect(cleanIndianWhatsAppNumber("").valid).toBe(false);
    expect(cleanIndianWhatsAppNumber("98765").valid).toBe(false);
    expect(cleanIndianWhatsAppNumber("1234567890").valid).toBe(false);
    expect(cleanIndianWhatsAppNumber("9876543210123").valid).toBe(false);
  });
});

describe("formatWhatsAppBillText", () => {
  it("formats a complete Dine-in receipt with GST, discount, and payment mode", () => {
    const text = formatWhatsAppBillText({
      id: "o123456789",
      orderType: "dine_in",
      table: 5,
      createdAt: 1734600000000,
      items: [
        { name: "Paneer Tikka", portion: "Full", qty: 1, price: 280 },
        { name: "Butter Naan", qty: 2, price: 50 },
      ],
      subtotal: 380,
      gstAmount: 19,
      billDiscount: 20,
      cashDiscount: 10,
      finalTotal: 369,
      payment: "upi",
    });

    expect(text).toContain("Eat & Park");
    expect(text).toContain("Bill No.: #12345678");
    expect(text).toContain("Order Type: Dine-in (Table 5)");
    expect(text).toContain("Paneer Tikka (Full) x 1 = ₹280");
    expect(text).toContain("Butter Naan x 2 = ₹100");
    expect(text).toContain("Subtotal: ₹380");
    expect(text).toContain("GST/Tax: ₹19");
    expect(text).toContain("Discount: -₹30");
    expect(text).toContain("Grand Total: ₹369");
    expect(text).toContain("Payment Mode: UPI");
    expect(text).toContain("Thank you for dining with Eat & Park!");
  });

  it("handles Takeaway and Delivery order types and omits zero GST/Discount", () => {
    const takeaway = formatWhatsAppBillText({
      id: "oAB12CD34",
      orderType: "parcel",
      fulfillmentMode: "takeaway",
      items: [{ name: "Veg Momo", qty: 1, price: 120 }],
      subtotal: 120,
      finalTotal: 120,
      payment: "cash",
    });
    expect(takeaway).toContain("Order Type: Takeaway");
    expect(takeaway).not.toContain("GST/Tax:");
    expect(takeaway).not.toContain("Discount:");
    expect(takeaway).toContain("Payment Mode: Cash");

    const delivery = formatWhatsAppBillText({
      id: "oZZ99YY88",
      orderType: "parcel",
      fulfillmentMode: "delivery",
      items: [],
      finalTotal: 0,
      payment: "card",
    });
    expect(delivery).toContain("Order Type: Delivery");
    expect(delivery).toContain("Payment Mode: Card");
  });

  it("builds a valid wa.me URL with country code 91", () => {
    const url = buildWhatsAppBillUrl("9876543210", "Eat & Park\nTotal: ₹100");
    expect(url).toBe("https://wa.me/919876543210?text=Eat%20%26%20Park%0ATotal%3A%20%E2%82%B9100");
  });
});
