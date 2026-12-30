import { describe, expect, test } from "vitest";
import {
  formatOrderShortId,
  getActiveCouponCandidates,
  getOrderMode,
  getRestaurantOpenStatus,
  getTrackingSteps,
  hasInstructionChip,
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
});
