import { describe, expect, test } from "vitest";
import {
  buildBookingReceiptPdf,
  buildEventUpiUrl,
  buildEventWhatsAppText,
  computeEventBill,
  DEFAULT_FEATURED_EVENT,
  EVENT_BOOKINGS_STORAGE_KEY,
  loadSavedBookings,
  normalizeEventGuests,
  normalizeFeaturedEvent,
  parseFoodPreferenceOptions,
  saveLocalBooking,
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

  test("parses and normalizes food preference config", () => {
    expect(parseFoodPreferenceOptions("Veg, Non-Veg, veg, Jain,  ")).toEqual(["Veg", "Non-Veg", "Jain"]);
    const ev = normalizeFeaturedEvent({
      enabled: true,
      foodPreferenceEnabled: true,
      foodPreferenceOptions: "Veg, Non-Veg, Both",
      foodPreferenceNote: "Unlimited starters",
    });
    expect(ev.foodPreferenceEnabled).toBe(true);
    expect(ev.foodPreferenceOptions).toBe("Veg, Non-Veg, Both");
    expect(ev.foodPreferenceNote).toBe("Unlimited starters");

    const disabled = normalizeFeaturedEvent({
      foodPreferenceEnabled: false,
      foodPreferenceOptions: "",
    });
    expect(disabled.foodPreferenceEnabled).toBe(false);
    expect(disabled.foodPreferenceOptions).toBe("");
  });

  test("includes food preference in WhatsApp text and generates PDF receipt", async () => {
    const booking = {
      id: "ev_pdf_123",
      type: "event",
      eventTitle: "New Year Eve Party",
      name: "Himanshu",
      phone: "7303267750",
      date: "2026-12-31",
      time: "08:00 PM",
      guests: 3,
      pricePerGuest: 499,
      totalAmount: 1497,
      foodPreference: "Veg",
      paymentMethod: "upi",
      paymentStatus: "payment_initiated",
      notes: "Window seat",
      createdAt: 1700000000000,
    };
    const waText = buildEventWhatsAppText(booking, "UTR9988");
    expect(waText).toContain("Food Preference: Veg");

    const blob = buildBookingReceiptPdf(booking, {
      name: "Eat & Park Restaurant",
      address: "Pakri, Ara",
      phones: ["7303267750"],
    }, { utr: "UTR9988" });
    expect(blob.type).toBe("application/pdf");
    const pdfText = await blob.text();
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("ev_pdf_123");
    expect(pdfText).toContain("New Year Eve Party");
    expect(pdfText).toContain("Veg");
    expect(pdfText).toContain("Rs. 1497");
    expect(pdfText).toContain("UTR9988");
  });

  test("generates PDF receipt for table bookings", async () => {
    const blob = buildBookingReceiptPdf({
      id: "b_table_1",
      type: "table",
      table: 5,
      name: "Aman",
      phone: "9876543210",
      date: "2026-12-31",
      time: "07:30 PM",
      guests: 4,
      status: "pending",
      createdAt: 1700000000000,
    });
    const pdfText = await blob.text();
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("TABLE BOOKING RECEIPT");
    expect(pdfText).toContain("Table 5");
  });

  test("saves and loads local bookings with deduplication", () => {
    const store = new Map();
    const prev = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    try {
      saveLocalBooking({ id: "ev_1", type: "event", eventTitle: "Party", createdAt: 100 });
      saveLocalBooking({ id: "ev_1", type: "event", eventTitle: "Party Updated", utr: "UTR1", createdAt: 100 });
      const loaded = loadSavedBookings();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].eventTitle).toBe("Party Updated");
      expect(loaded[0].utr).toBe("UTR1");
      expect(store.has(EVENT_BOOKINGS_STORAGE_KEY)).toBe(true);
    } finally {
      globalThis.localStorage = prev;
    }
  });
});
