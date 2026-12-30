import { describe, expect, test } from "vitest";
import {
  buildEventUpiUrl,
  buildEventWhatsAppText,
  computeEventBill,
  DEFAULT_FEATURED_EVENT,
  normalizeEventGuests,
  normalizeFeaturedEvent,
} from "./eventBooking";

describe("eventBooking helpers", () => {
  test("normalizes featured event config safely", () => {
    expect(normalizeFeaturedEvent(null)).toEqual(DEFAULT_FEATURED_EVENT);
    const ev = normalizeFeaturedEvent({
      enabled: true,
      title: "  New Year Bash  ",
      pricePerGuest: "799",
      badge: "",
    });
    expect(ev.enabled).toBe(true);
    expect(ev.title).toBe("New Year Bash");
    expect(ev.pricePerGuest).toBe(799);
    expect(ev.badge).toBe(DEFAULT_FEATURED_EVENT.badge);
  });

  test("clamps invalid prices and guest counts", () => {
    expect(normalizeFeaturedEvent({ pricePerGuest: -50 }).pricePerGuest).toBe(DEFAULT_FEATURED_EVENT.pricePerGuest);
    expect(normalizeEventGuests(0)).toBe(1);
    expect(normalizeEventGuests(500)).toBe(200);
    expect(normalizeEventGuests("4")).toBe(4);
  });

  test("computes live event bill accurately", () => {
    expect(computeEventBill({ pricePerGuest: 499, guests: 4 })).toEqual({
      pricePerGuest: 499,
      guests: 4,
      totalAmount: 1996,
    });
    expect(computeEventBill({ pricePerGuest: 0, guests: 3 })).toEqual({
      pricePerGuest: 0,
      guests: 3,
      totalAmount: 0,
    });
  });

  test("builds UPI deep link and WhatsApp summary", () => {
    const url = buildEventUpiUrl({
      upiId: "eatpark@upi",
      restaurantName: "Eat & Park",
      amount: 1497,
      bookingId: "ev_12345678",
    });
    expect(url).toContain("upi://pay?");
    expect(url).toContain("am=1497");
    expect(url).toContain("eatpark%40upi");

    const text = buildEventWhatsAppText({
      id: "ev_1",
      eventTitle: "New Year Eve Party",
      name: "Himanshu",
      phone: "7303267750",
      date: "2026-12-31",
      time: "08:00 PM",
      guests: 3,
      pricePerGuest: 499,
      totalAmount: 1497,
      paymentStatus: "payment_initiated",
      notes: "Veg table",
    }, "UTR12345");
    expect(text).toContain("₹1497");
    expect(text).toContain("UTR12345");
    expect(text).toContain("Veg table");
  });
});
