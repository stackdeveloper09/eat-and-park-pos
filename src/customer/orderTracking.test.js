import { describe, expect, test } from "vitest";
import {
  CUSTOMER_GST_PCT,
  calcCustomerBillBreakdown,
  calcCustomerOrderBill,
  formatItemRating,
  formatOrderShortId,
  getActiveCouponCandidates,
  getOrderMode,
  getRestaurantOpenStatus,
  getTrackingSteps,
  hasInstructionChip,
  isVegMenuItem,
  optimizeImageUrl,
  toggleInstructionChip,
} from "./orderTracking";

describe("customer orderTracking helpers", () => {
  test("formatOrderShortId produces unified short codes", () => {
    expect(formatOrderShortId("oabc123def456")).toBe("#ABC1");
    expect(formatOrderShortId("oabc123def456", "#42")).toBe("#42");
    expect(formatOrderShortId("oabc123def456", 99)).toBe("#99");
    expect(formatOrderShortId("")).toBe("#ORDER");
  });

  test("getOrderMode detects dine_in, takeaway, and delivery accurately", () => {
    expect(getOrderMode({ orderType: "dine_in", table: 4 })).toBe("dine_in");
    expect(getOrderMode({ orderType: "parcel", fulfillmentMode: "takeaway", table: 4 })).toBe("takeaway");
    expect(getOrderMode({ orderType: "parcel", fulfillmentMode: "delivery", table: 0 })).toBe("delivery");
    expect(getOrderMode({ orderType: "parcel", notes: "[TAKEAWAY] extra chutney", table: 2 })).toBe("takeaway");
    expect(getOrderMode({ orderType: "parcel", customer: { address: "Girja More" }, table: 0 })).toBe("delivery");
  });

  test("getTrackingSteps omits delivery rider step for dine-in and takeaway", () => {
    const dineIn = getTrackingSteps({ orderType: "dine_in", table: 2 });
    const takeaway = getTrackingSteps({ orderType: "parcel", fulfillmentMode: "takeaway", table: 2 });
    const delivery = getTrackingSteps({ orderType: "parcel", fulfillmentMode: "delivery", table: 0 });

    expect(dineIn.map((s) => s.id)).toEqual(["new", "preparing", "ready", "served"]);
    expect(takeaway.map((s) => s.id)).toEqual(["new", "preparing", "ready", "served"]);
    expect(delivery.map((s) => s.id)).toEqual(["new", "preparing", "ready", "out_for_delivery", "served"]);
  });

  test("getRestaurantOpenStatus respects IST opening window (11 AM - 10 PM)", () => {
    expect(getRestaurantOpenStatus(new Date("2026-12-30T07:00:00Z")).isOpen).toBe(true); // 12:30 PM IST
    expect(getRestaurantOpenStatus(new Date("2026-12-30T18:00:00Z")).isOpen).toBe(false); // 11:30 PM IST
  });

  test("toggleInstructionChip adds and removes preference chips cleanly", () => {
    let notes = "";
    notes = toggleInstructionChip(notes, "Less spicy");
    expect(notes).toBe("Less spicy");
    expect(hasInstructionChip(notes, "less spicy")).toBe(true);

    notes = toggleInstructionChip(notes, "No onion");
    expect(notes).toBe("Less spicy, No onion");

    notes = toggleInstructionChip(notes, "Less spicy");
    expect(notes).toBe("No onion");
    expect(hasInstructionChip(notes, "Less spicy")).toBe(false);
  });

  test("getActiveCouponCandidates computes eligibility and exact remaining spend", () => {
    const list = getActiveCouponCandidates(
      [
        { code: "save20", active: true, discount: 20, min: 500 },
        { code: "welcome10", active: true, discount: 10, min: 100, firstOrderOnly: true },
        { code: "old", active: true, discount: 30, endDate: "2026-01-01" },
        { code: "off", active: false, discount: 50 },
        { code: "maxed", active: true, discount: 15, usageLimit: 5, usedCount: 5 },
      ],
      350,
      100,
      1,
      "2026-12-30",
    );

    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ code: "SAVE20", eligible: false, reason: "Add ₹150 more" });
    expect(list[1]).toMatchObject({ code: "WELCOME10", eligible: false, reason: "First order only" });

    const unlocked = getActiveCouponCandidates(
      [{ code: "save20", active: true, discount: 20, min: 300 }],
      350,
      0,
      0,
      "2026-12-30",
    );
    expect(unlocked[0]).toMatchObject({ code: "SAVE20", eligible: true, reason: "" });
  });

  test("optimizeImageUrl injects WebP/auto quality transforms for Cloudinary URLs only", () => {
    expect(optimizeImageUrl("https://res.cloudinary.com/nnddxvcn/image/upload/v123/dish.jpg", 400))
      .toBe("https://res.cloudinary.com/nnddxvcn/image/upload/f_auto,q_auto,w_400,c_limit/v123/dish.jpg");
    expect(optimizeImageUrl("https://res.cloudinary.com/nnddxvcn/image/upload/f_auto,q_auto/v123/dish.jpg"))
      .toBe("https://res.cloudinary.com/nnddxvcn/image/upload/f_auto,q_auto/v123/dish.jpg");
    expect(optimizeImageUrl("https://example.com/photo.jpg"))
      .toBe("https://example.com/photo.jpg");
    expect(optimizeImageUrl("")).toBe("");
  });

  test("calcCustomerBillBreakdown adds 5% GST (2.5% CGST + 2.5% SGST) after discounts", () => {
    expect(CUSTOMER_GST_PCT).toBe(5);
    expect(calcCustomerBillBreakdown({ subtotal: 200 })).toEqual({
      subtotal: 200,
      discountTotal: 0,
      taxable: 200,
      gstRate: 5,
      cgst: 5,
      sgst: 5,
      gstAmount: 10,
      deliveryFee: 0,
      roundOff: 0,
      finalTotal: 210,
    });

    expect(calcCustomerBillBreakdown({ subtotal: 150, couponDiscount: 15 })).toEqual({
      subtotal: 150,
      discountTotal: 15,
      taxable: 135,
      gstRate: 5,
      cgst: 3.38,
      sgst: 3.38,
      gstAmount: 6.76,
      deliveryFee: 0,
      roundOff: 0.24,
      finalTotal: 142,
    });
  });

  test("calcCustomerOrderBill computes running bill total with 5% GST", () => {
    const runningOrder = {
      items: [
        { name: "Paneer Tikka", price: 200, qty: 1, kotNumber: 1 },
        { name: "Butter Naan", price: 50, qty: 2, kotNumber: 2 },
      ],
      kots: [
        { kotNumber: 1, isRunning: false },
        { kotNumber: 2, isRunning: true },
      ],
      discount: 0,
      loyaltyDiscount: 0,
      vipDiscount: 0,
      deliveryFee: 0,
      finalTotal: 200,
    };

    const bill = calcCustomerOrderBill(runningOrder);
    expect(bill.subtotal).toBe(300);
    expect(bill.gstRate).toBe(5);
    expect(bill.cgst).toBe(7.5);
    expect(bill.sgst).toBe(7.5);
    expect(bill.gstAmount).toBe(15);
    expect(bill.finalTotal).toBe(315);
  });

  test("isVegMenuItem handles boolean, legacy isVeg, and string food types", () => {
    expect(isVegMenuItem({ veg: true })).toBe(true);
    expect(isVegMenuItem({ veg: false })).toBe(false);
    expect(isVegMenuItem({ isVeg: false })).toBe(false);
    expect(isVegMenuItem({ veg: "non-veg" })).toBe(false);
    expect(isVegMenuItem({ veg: "veg" })).toBe(true);
    expect(isVegMenuItem({ name: "Plain Rice" })).toBe(true);
  });

  test("formatItemRating returns formatted real rating or null instead of fake default", () => {
    expect(formatItemRating({ rating: 4.7 })).toBe("4.7 ★");
    expect(formatItemRating({ rating: 5 })).toBe("5.0 ★");
    expect(formatItemRating({ rating: 0 })).toBeNull();
    expect(formatItemRating({ rating: 6 })).toBeNull();
    expect(formatItemRating({})).toBeNull();
  });

  test("calcCustomerOrderBill reflects admin-applied discount, GST, and exact finalTotal live", () => {
    const editedOrder = {
      items: [{ name: "Paneer Handi", price: 400, qty: 1 }],
      subtotal: 400,
      billDiscountPct: 10,
      billDiscount: 40,
      discountReason: "Regular guest",
      gstRate: 5,
      gstAmount: 18,
      cashDiscount: 10,
      finalTotal: 368,
      billEditedAt: 1798649999000,
    };

    const bill = calcCustomerOrderBill(editedOrder);
    expect(bill.billEditedByStaff).toBe(true);
    expect(bill.subtotal).toBe(400);
    expect(bill.discountTotal).toBe(50);
    expect(bill.discountReason).toBe("Regular guest");
    expect(bill.gstRate).toBe(5);
    expect(bill.finalTotal).toBe(368);

    const zeroGstEdited = calcCustomerOrderBill({
      items: [{ name: "Thali", price: 200, qty: 1 }],
      billDiscount: 20,
      gstRate: 0,
      finalTotal: 180,
      billEditedAt: 1798649999000,
    });
    expect(zeroGstEdited.gstRate).toBe(0);
    expect(zeroGstEdited.finalTotal).toBe(180);
  });
});
