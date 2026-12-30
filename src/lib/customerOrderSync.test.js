import { describe, expect, test } from "vitest";
import { buildCustomerDiscountReason, getCustomerOrderFeatures } from "./customerOrderSync";

describe("customerOrderSync", () => {
  test("extracts coupon, loyalty, VIP, reward, stamp, tip, GST, and running KOTs", () => {
    const order = {
      items: [{ name: "Paneer Tikka", price: 250, qty: 2 }],
      subtotal: 500,
      discount: 10,
      couponCode: "save10",
      couponDiscountAmount: 50,
      loyaltyDiscount: 20,
      loyaltyTier: "Gold",
      vipDiscount: 100,
      gstRate: 5,
      gstAmount: 16.5,
      claimedReward: "Free French Fry",
      rewardUsedCoins: 300,
      notes: "Less spicy, Redeem Stamp Reward",
      customerTip: 30,
      cabinPricingApplied: true,
      cabinPricingLabel: "Cabin Rate (+10%)",
      isScheduled: true,
      scheduledDate: "2026-12-31",
      scheduledTime: "20:00",
      kots: [
        { kotNumber: 1, isRunning: false },
        { kotNumber: 2, isRunning: true },
      ],
    };

    const f = getCustomerOrderFeatures(order);
    expect(f.totalDiscount).toBe(170);
    expect(f.couponCode).toBe("SAVE10");
    expect(f.couponDiscount).toBe(50);
    expect(f.loyaltyDiscount).toBe(20);
    expect(f.vipDiscount).toBe(100);
    expect(f.effectiveDiscountPct).toBe(34);
    expect(f.claimedReward).toBe("Free French Fry");
    expect(f.stampRewardRequested).toBe(true);
    expect(f.customerTip).toBe(30);
    expect(f.gstRate).toBe(5);
    expect(f.hasRunningKots).toBe(true);
    expect(f.kotCount).toBe(2);
    expect(f.summaryChips.length).toBeGreaterThanOrEqual(8);
  });

  test("derives coupon discount from percent on older customer orders", () => {
    const order = {
      items: [{ name: "Biryani", price: 200, qty: 1 }],
      discount: 15,
      couponCode: "WELCOME15",
    };

    const f = getCustomerOrderFeatures(order);
    expect(f.totalDiscount).toBe(30);
    expect(f.effectiveDiscountPct).toBe(15);
    expect(f.hasCustomerDiscount).toBe(true);
    expect(f.discountReason).toContain("WELCOME15");
  });

  test("respects manual staff bill edit without overwriting with old customer discount", () => {
    const order = {
      items: [{ name: "Thali", price: 300, qty: 1 }],
      discount: 10,
      couponDiscountAmount: 30,
      billEditedAt: 1700000000000,
      billDiscount: 0,
      billDiscountPct: 0,
    };

    const f = getCustomerOrderFeatures(order);
    expect(f.totalDiscount).toBe(0);
    expect(f.effectiveDiscountPct).toBe(0);
  });

  test("buildCustomerDiscountReason joins parts cleanly", () => {
    expect(buildCustomerDiscountReason({
      couponCode: "SAVE20",
      couponPct: 20,
      couponDiscount: 100,
      vipDiscount: 50,
    })).toBe("Coupon SAVE20 20% (-₹100) + VIP Elite (-₹50)");
  });
});
