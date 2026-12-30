export const DEFAULT_FEATURED_EVENT = {
  enabled: false,
  id: "ny-eve-2026",
  title: "New Year Eve Party",
  subtitle: "Live DJ · Gala Dinner · Countdown Celebration",
  badge: "TONIGHT'S EVENT",
  date: "2026-12-31",
  time: "08:00 PM",
  pricePerGuest: 499,
  ctaLabel: "Book Now",
  note: "Limited seats · Pay via UPI or at venue to confirm",
  updatedAt: 0,
};

function cleanText(val, fallback, maxLen) {
  const s = String(val ?? "").trim();
  return (s || fallback).slice(0, maxLen);
}

export function normalizeFeaturedEvent(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_FEATURED_EVENT };
  const parsedPrice = Number(raw.pricePerGuest);
  const pricePerGuest = Number.isFinite(parsedPrice) && parsedPrice >= 0
    ? Math.min(100000, Math.round(parsedPrice))
    : DEFAULT_FEATURED_EVENT.pricePerGuest;
  return {
    enabled: raw.enabled === true,
    id: cleanText(raw.id, DEFAULT_FEATURED_EVENT.id, 60),
    title: cleanText(raw.title, DEFAULT_FEATURED_EVENT.title, 80),
    subtitle: cleanText(raw.subtitle, DEFAULT_FEATURED_EVENT.subtitle, 140),
    badge: cleanText(raw.badge, DEFAULT_FEATURED_EVENT.badge, 32),
    date: cleanText(raw.date, DEFAULT_FEATURED_EVENT.date, 20),
    time: cleanText(raw.time, DEFAULT_FEATURED_EVENT.time, 20),
    pricePerGuest,
    ctaLabel: cleanText(raw.ctaLabel, DEFAULT_FEATURED_EVENT.ctaLabel, 24),
    note: cleanText(raw.note, DEFAULT_FEATURED_EVENT.note, 140),
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

export function normalizeEventGuests(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(200, n);
}

export function computeEventBill({ pricePerGuest, guests }) {
  const rate = Math.max(0, Math.round(Number(pricePerGuest) || 0));
  const count = normalizeEventGuests(guests);
  const totalAmount = rate * count;
  return {
    pricePerGuest: rate,
    guests: count,
    totalAmount,
  };
}

export function buildEventUpiUrl({ upiId, restaurantName, amount, bookingId }) {
  if (!upiId) return "";
  const am = Math.max(0, Math.round((Number(amount) || 0) * 100) / 100);
  const ref = String(bookingId || "").replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase();
  const note = ref ? `Event ${ref}` : "Event Booking";
  return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(restaurantName || "Eat & Park")}&am=${am}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export function buildEventWhatsAppText(booking, utr = "") {
  const payLabel = booking.paymentStatus === "paid"
    ? "PAID"
    : booking.paymentStatus === "payment_initiated"
      ? "UPI PAYMENT SENT (Verify)"
      : "PAY AT VENUE";
  const lines = [
    `🎉 *EVENT BOOKING REQUEST*`,
    `Booking ID: ${booking.id}`,
    `Event: ${booking.eventTitle || "Special Event"}`,
    `Name: ${booking.name}`,
    `Phone: ${booking.phone}`,
    `Date & Time: ${booking.date} at ${booking.time}`,
    `Guests: ${booking.guests}`,
    `Bill: ₹${Number(booking.pricePerGuest) || 0} x ${booking.guests} = *₹${Number(booking.totalAmount) || 0}*`,
    `Payment: ${payLabel}`,
  ];
  if (utr) lines.push(`UTR / Ref: ${utr}`);
  if (booking.notes) lines.push(`Notes: ${booking.notes}`);
  return lines.join("\n");
}
