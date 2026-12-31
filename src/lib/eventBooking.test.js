import { describe, expect, test } from "vitest";
import {
  adjustFoodBreakdownOption,
  aggregateFoodPreferenceTotals,
  buildBookingReceiptPdf,
  buildEventShareMessage,
  buildEventUpiUrl,
  buildEventWhatsAppText,
  computeEventBill,
  computeEventPassBill,
  computeVenueAdvance,
  createDefaultFoodBreakdown,
  DEFAULT_EVENT_PASS_TIERS,
  DEFAULT_FEATURED_EVENT,
  EVENT_BOOKINGS_STORAGE_KEY,
  formatEventPriceSummary,
  formatFoodPreferenceBreakdown,
  formatPassSummary,
  getBookingPaymentAmounts,
  getEventBookingShareUrl,
  isDirectEventBookingUrl,
  loadSavedBookings,
  mergeFoodBreakdowns,
  normalizeEventGuests,
  normalizeEventPassTiers,
  normalizeFeaturedEvent,
  parseFoodPreferenceOptions,
  reconcileFoodBreakdown,
  saveLocalBooking,
  sumFoodBreakdown,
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

  test("manages per-guest food preference split accurately", () => {
    const options = ["Veg", "Non-Veg", "Both"];
    expect(createDefaultFoodBreakdown(options, 4)).toEqual({ Veg: 4 });

    let split = { Veg: 4 };
    split = adjustFoodBreakdownOption(split, options, "Veg", 1, 4);
    split = adjustFoodBreakdownOption(split, options, "Non-Veg", 3, 4);
    expect(split).toEqual({ Veg: 1, "Non-Veg": 3 });
    expect(sumFoodBreakdown(split)).toBe(4);
    expect(formatFoodPreferenceBreakdown(split, options)).toBe("1 Veg, 3 Non-Veg");

    // Cannot exceed total guest count
    expect(adjustFoodBreakdownOption(split, options, "Both", 2, 4)).toEqual({ Veg: 1, "Non-Veg": 3 });

    // Reconciles cleanly when guests drop from 4 to 2
    expect(reconcileFoodBreakdown(split, options, 2)).toEqual({ Veg: 1, "Non-Veg": 1 });

    // Single guest formatting stays clean
    expect(formatFoodPreferenceBreakdown({ "Non-Veg": 1 }, options)).toBe("Non-Veg");

    // WhatsApp + PDF fallback from breakdown when foodPreference string is omitted
    const booking = {
      id: "ev_split_4",
      type: "event",
      eventTitle: "New Year Eve Party",
      name: "Ravi",
      phone: "9876543210",
      date: "2026-12-31",
      time: "08:00 PM",
      guests: 4,
      pricePerGuest: 499,
      totalAmount: 1996,
      foodPreferenceBreakdown: { "Non-Veg": 3, Veg: 1 },
      paymentStatus: "pay_at_venue",
      createdAt: 1700000000000,
    };
    expect(buildEventWhatsAppText(booking)).toContain("Food Preference: 3 Non-Veg, 1 Veg");

    // Staff aggregation sums across split & legacy bookings
    expect(aggregateFoodPreferenceTotals([
      booking,
      { guests: 2, foodPreference: "Veg" },
    ])).toEqual({ "Non-Veg": 3, Veg: 3 });
  });

  test("computes Pay at Venue minimal advance and includes it in WhatsApp/PDF", async () => {
    expect(computeVenueAdvance({
      event: { venueAdvanceEnabled: true, venueAdvanceType: "flat", venueAdvanceAmount: 200 },
      totalAmount: 1996,
      guests: 4,
    })).toEqual({
      required: true,
      advanceAmount: 200,
      balanceAmount: 1796,
      type: "flat",
    });

    expect(computeVenueAdvance({
      event: { venueAdvanceEnabled: true, venueAdvanceType: "per_guest", venueAdvanceAmount: 100 },
      totalAmount: 1996,
      guests: 4,
    })).toEqual({
      required: true,
      advanceAmount: 400,
      balanceAmount: 1596,
      type: "per_guest",
    });

    // Clamps to totalAmount and disables for free events or when turned off
    expect(computeVenueAdvance({
      event: { venueAdvanceEnabled: true, venueAdvanceType: "flat", venueAdvanceAmount: 5000 },
      totalAmount: 499,
      guests: 1,
    })).toEqual({
      required: true,
      advanceAmount: 499,
      balanceAmount: 0,
      type: "flat",
    });
    expect(computeVenueAdvance({
      event: { venueAdvanceEnabled: false, venueAdvanceAmount: 200 },
      totalAmount: 1000,
      guests: 2,
    }).required).toBe(false);
    expect(computeVenueAdvance({
      event: { venueAdvanceEnabled: true, venueAdvanceAmount: 200 },
      totalAmount: 0,
      guests: 2,
    }).required).toBe(false);

    const normalized = normalizeFeaturedEvent({
      venueAdvanceEnabled: true,
      venueAdvanceType: "per_guest",
      venueAdvanceAmount: "150",
    });
    expect(normalized.venueAdvanceType).toBe("per_guest");
    expect(normalized.venueAdvanceAmount).toBe(150);

    const advBooking = {
      id: "ev_adv_1",
      type: "event",
      eventTitle: "New Year Eve Party",
      name: "Karan",
      phone: "9876543210",
      date: "2026-12-31",
      time: "08:00 PM",
      guests: 4,
      pricePerGuest: 499,
      totalAmount: 1996,
      advanceAmount: 200,
      paymentMethod: "venue_advance",
      paymentStatus: "advance_pending",
      createdAt: 1700000000000,
    };
    expect(getBookingPaymentAmounts(advBooking)).toEqual({
      isVenueAdvance: true,
      totalAmount: 1996,
      payNowAmount: 200,
      advanceAmount: 200,
      balanceAmount: 1796,
    });
    expect(getBookingPaymentAmounts({ ...advBooking, paymentStatus: "paid" }).balanceAmount).toBe(0);

    const waText = buildEventWhatsAppText(advBooking, "UTR5566");
    expect(waText).toContain("₹200");
    expect(waText).toContain("₹1796");

    const pdfText = await buildBookingReceiptPdf(advBooking).text();
    expect(pdfText).toContain("MIN. ADVANCE DUE NOW");
    expect(pdfText).toContain("Rs. 200");
    expect(pdfText).toContain("BALANCE AT VENUE");
    expect(pdfText).toContain("Rs. 1796");
  });

  test("detects direct event booking URLs and builds share link message", () => {
    expect(isDirectEventBookingUrl({ pathname: "/event", search: "" })).toBe(true);
    expect(isDirectEventBookingUrl({ pathname: "/event/", search: "" })).toBe(true);
    expect(isDirectEventBookingUrl({ pathname: "/book-event", search: "" })).toBe(true);
    expect(isDirectEventBookingUrl({ pathname: "/", search: "?event=book" })).toBe(true);
    expect(isDirectEventBookingUrl({ pathname: "/", search: "?view=event" })).toBe(true);
    expect(isDirectEventBookingUrl({ pathname: "/", search: "" })).toBe(false);
    expect(isDirectEventBookingUrl({ pathname: "/menu", search: "" })).toBe(false);

    const url = getEventBookingShareUrl("https://eatndpark.vercel.app/");
    expect(url).toBe("https://eatndpark.vercel.app/event");

    const msg = buildEventShareMessage({
      title: "New Year Eve Party",
      subtitle: "Live DJ · Gala Dinner",
      date: "2026-12-31",
      time: "08:00 PM",
      pricePerGuest: 499,
      passPricingEnabled: false,
    }, url);
    expect(msg).toContain("New Year Eve Party");
    expect(msg).toContain("₹499/guest");
    expect(msg).toContain("https://eatndpark.vercel.app/event");
  });

  test("supports tiered pass pricing for Solo Veg (699), Solo Non-Veg (799), and Couple (1199)", async () => {
    expect(DEFAULT_EVENT_PASS_TIERS.map((t) => [t.id, t.price, t.guests])).toEqual([
      ["solo_veg", 699, 1],
      ["solo_nonveg", 799, 1],
      ["couple", 1199, 2],
    ]);

    // Legacy Firestore doc without passTiers upgrades to default pass pricing
    const ev = normalizeFeaturedEvent({ enabled: true, title: "NYE Party", pricePerGuest: 499 });
    expect(ev.passPricingEnabled).toBe(true);
    expect(normalizeEventPassTiers(ev.passTiers)).toHaveLength(3);
    expect(formatEventPriceSummary(ev)).toContain("₹699");
    expect(formatEventPriceSummary(ev)).toContain("₹799");
    expect(formatEventPriceSummary(ev)).toContain("₹1199");

    const passBill = computeEventPassBill(
      { solo_veg: 1, solo_nonveg: 1, couple: 1 },
      ev.passTiers,
    );
    expect(passBill.totalPasses).toBe(3);
    expect(passBill.guests).toBe(4);
    expect(passBill.totalAmount).toBe(699 + 799 + 1199);
    expect(passBill.fixedFoodBreakdown).toEqual({ Veg: 1, "Non-Veg": 1 });
    expect(passBill.flexGuests).toBe(2);

    const summary = formatPassSummary(passBill.selection, ev.passTiers);
    expect(summary).toBe("1× Solo Entry (Veg), 1× Solo Entry (Non-Veg), 1× Couple Entry");

    const combinedFood = mergeFoodBreakdowns(passBill.fixedFoodBreakdown, { Veg: 1, "Non-Veg": 1 });
    expect(combinedFood).toEqual({ Veg: 2, "Non-Veg": 2 });

    const shareMsg = buildEventShareMessage(ev, "https://eatndpark.vercel.app/event");
    expect(shareMsg).toContain("Solo Entry (Veg): ₹699");
    expect(shareMsg).toContain("Solo Entry (Non-Veg): ₹799");
    expect(shareMsg).toContain("Couple Entry: ₹1199");

    const booking = {
      id: "ev_tiers_1",
      type: "event",
      eventTitle: "NYE Party",
      name: "Rahul",
      phone: "9876543210",
      date: "2026-12-31",
      time: "08:00 PM",
      guests: passBill.guests,
      totalAmount: passBill.totalAmount,
      passSummary: summary,
      passBreakdown: passBill.selection,
      foodPreference: formatFoodPreferenceBreakdown(combinedFood, ["Veg", "Non-Veg", "Both"]),
      foodPreferenceBreakdown: combinedFood,
      paymentMethod: "upi",
      paymentStatus: "payment_initiated",
      status: "pending",
      createdAt: 1700000000000,
    };
    const waText = buildEventWhatsAppText(booking, "UTR9988");
    expect(waText).toContain("Passes: 1× Solo Entry (Veg), 1× Solo Entry (Non-Veg), 1× Couple Entry");
    expect(waText).toContain("Total Bill: *₹2697*");

    const pdfText = await buildBookingReceiptPdf(booking).text();
    expect(pdfText).toContain("Passes");
    expect(pdfText).toContain("Solo Entry \\(Veg\\)");
    expect(pdfText).toContain("Entry Passes \\(4 guests\\)");
    expect(pdfText).toContain("Rs. 2697");
  });
});
