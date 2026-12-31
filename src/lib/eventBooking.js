export const EVENT_BOOKINGS_STORAGE_KEY = "eatpark_bookings";

export const DEFAULT_FOOD_PREFERENCE_PRESETS = [
  "Veg",
  "Non-Veg",
  "Both",
  "Jain",
  "Kids Menu",
];

export const DEFAULT_EVENT_PASS_TIERS = [
  { id: "solo_veg", label: "Solo Entry (Veg)", price: 699, guests: 1, foodType: "Veg" },
  { id: "solo_nonveg", label: "Solo Entry (Non-Veg)", price: 799, guests: 1, foodType: "Non-Veg" },
  { id: "couple", label: "Couple Entry", price: 1199, guests: 2, foodType: "" },
];

export const DEFAULT_FEATURED_EVENT = {
  enabled: false,
  id: "ny-eve-2026",
  title: "New Year Eve Party",
  subtitle: "Live DJ · Gala Dinner · Countdown Celebration",
  badge: "TONIGHT'S EVENT",
  date: "2026-12-31",
  time: "08:00 PM",
  pricePerGuest: 699,
  passPricingEnabled: true,
  passTiers: DEFAULT_EVENT_PASS_TIERS,
  ctaLabel: "Book Now",
  note: "Limited seats · Pay via UPI or at venue to confirm",
  foodPreferenceEnabled: true,
  foodPreferenceOptions: "Veg, Non-Veg, Both",
  foodPreferenceNote: "",
  venueAdvanceEnabled: true,
  venueAdvanceType: "flat", // "flat" | "per_guest"
  venueAdvanceAmount: 100,
  updatedAt: 0,
};

function cleanText(val, fallback, maxLen) {
  const s = String(val ?? "").trim();
  return (s || fallback).slice(0, maxLen);
}

export function parseFoodPreferenceOptions(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw ?? "").split(/[,|\n]+/);
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const cleaned = String(part ?? "").trim().slice(0, 32);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 8) break;
  }
  return out;
}

export function normalizeEventPassTiers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_EVENT_PASS_TIERS.map((t) => ({ ...t }));
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rawId = String(item.id || `pass_${i + 1}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 32);
    const id = rawId || `pass_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = cleanText(item.label, `Pass ${i + 1}`, 48);
    const parsedPrice = Number(item.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0
      ? Math.min(100000, Math.round(parsedPrice))
      : 0;
    const parsedGuests = Math.floor(Number(item.guests));
    const guests = Number.isFinite(parsedGuests) && parsedGuests >= 1
      ? Math.min(20, parsedGuests)
      : 1;
    const foodType = String(item.foodType ?? "").trim().slice(0, 32);
    out.push({ id, label, price, guests, foodType });
    if (out.length >= 6) break;
  }
  return out.length > 0 ? out : DEFAULT_EVENT_PASS_TIERS.map((t) => ({ ...t }));
}

export function normalizeFeaturedEvent(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_FEATURED_EVENT, passTiers: DEFAULT_EVENT_PASS_TIERS.map((t) => ({ ...t })) };
  const parsedPrice = Number(raw.pricePerGuest);
  const pricePerGuest = Number.isFinite(parsedPrice) && parsedPrice >= 0
    ? Math.min(100000, Math.round(parsedPrice))
    : DEFAULT_FEATURED_EVENT.pricePerGuest;
  const passPricingEnabled = raw.passPricingEnabled !== false;
  const passTiers = normalizeEventPassTiers(raw.passTiers);
  const foodPreferenceEnabled = raw.foodPreferenceEnabled !== false;
  const rawOptions = raw.foodPreferenceOptions !== undefined
    ? String(raw.foodPreferenceOptions ?? "").trim()
    : DEFAULT_FEATURED_EVENT.foodPreferenceOptions;
  const foodPreferenceOptions = rawOptions
    ? parseFoodPreferenceOptions(rawOptions).join(", ")
    : "";
  const venueAdvanceEnabled = raw.venueAdvanceEnabled !== false;
  const venueAdvanceType = raw.venueAdvanceType === "per_guest" ? "per_guest" : "flat";
  const parsedAdvance = Number(raw.venueAdvanceAmount);
  const venueAdvanceAmount = raw.venueAdvanceAmount !== undefined && Number.isFinite(parsedAdvance) && parsedAdvance >= 0
    ? Math.min(100000, Math.round(parsedAdvance))
    : DEFAULT_FEATURED_EVENT.venueAdvanceAmount;
  return {
    enabled: raw.enabled === true,
    id: cleanText(raw.id, DEFAULT_FEATURED_EVENT.id, 60),
    title: cleanText(raw.title, DEFAULT_FEATURED_EVENT.title, 80),
    subtitle: cleanText(raw.subtitle, DEFAULT_FEATURED_EVENT.subtitle, 140),
    badge: cleanText(raw.badge, DEFAULT_FEATURED_EVENT.badge, 32),
    date: cleanText(raw.date, DEFAULT_FEATURED_EVENT.date, 20),
    time: cleanText(raw.time, DEFAULT_FEATURED_EVENT.time, 20),
    pricePerGuest,
    passPricingEnabled,
    passTiers,
    ctaLabel: cleanText(raw.ctaLabel, DEFAULT_FEATURED_EVENT.ctaLabel, 24),
    note: cleanText(raw.note, DEFAULT_FEATURED_EVENT.note, 140),
    foodPreferenceEnabled,
    foodPreferenceOptions: foodPreferenceOptions || (foodPreferenceEnabled ? DEFAULT_FEATURED_EVENT.foodPreferenceOptions : ""),
    foodPreferenceNote: String(raw.foodPreferenceNote ?? "").trim().slice(0, 140),
    venueAdvanceEnabled,
    venueAdvanceType,
    venueAdvanceAmount,
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

export function normalizeEventGuests(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(200, n);
}

export function sumFoodBreakdown(breakdown) {
  if (!breakdown || typeof breakdown !== "object") return 0;
  let total = 0;
  for (const val of Object.values(breakdown)) {
    const n = Math.floor(Number(val));
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

export function sanitizeFoodBreakdown(breakdown, options = []) {
  if (!breakdown || typeof breakdown !== "object") return {};
  const allowedKeys = Array.isArray(options) && options.length > 0
    ? new Map(options.map((opt) => [String(opt).toLowerCase(), opt]))
    : null;
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(breakdown)) {
    const n = Math.floor(Number(rawVal));
    if (!Number.isFinite(n) || n <= 0) continue;
    const key = allowedKeys
      ? allowedKeys.get(String(rawKey).trim().toLowerCase())
      : String(rawKey).trim().slice(0, 32);
    if (!key) continue;
    out[key] = (out[key] || 0) + n;
  }
  return out;
}

export function createDefaultFoodBreakdown(options = [], guests = 1) {
  const cleanOpts = parseFoodPreferenceOptions(options);
  if (cleanOpts.length === 0) return {};
  return { [cleanOpts[0]]: normalizeEventGuests(guests) };
}

export function reconcileFoodBreakdown(breakdown, options = [], guests = 1) {
  const cleanOpts = parseFoodPreferenceOptions(options);
  const maxGuests = normalizeEventGuests(guests);
  const clean = sanitizeFoodBreakdown(breakdown, cleanOpts);
  let total = sumFoodBreakdown(clean);
  if (total <= maxGuests) return clean;

  let excess = total - maxGuests;
  const next = { ...clean };
  const orderedKeys = [
    ...cleanOpts.filter((opt) => next[opt] > 0),
    ...Object.keys(next).filter((k) => !cleanOpts.includes(k)),
  ];
  for (let i = orderedKeys.length - 1; i >= 0 && excess > 0; i -= 1) {
    const key = orderedKeys[i];
    const take = Math.min(next[key], excess);
    next[key] -= take;
    excess -= take;
    if (next[key] <= 0) delete next[key];
  }
  return next;
}

export function adjustFoodBreakdownOption(breakdown, options = [], option = "", nextCount = 0, guests = 1) {
  const cleanOpts = parseFoodPreferenceOptions(options);
  const maxGuests = normalizeEventGuests(guests);
  const clean = reconcileFoodBreakdown(breakdown, cleanOpts, maxGuests);
  const target = cleanOpts.find((o) => o.toLowerCase() === String(option).trim().toLowerCase());
  if (!target) return clean;

  const otherTotal = sumFoodBreakdown(clean) - (clean[target] || 0);
  const maxForTarget = Math.max(0, maxGuests - otherTotal);
  const desired = Math.floor(Number(nextCount));
  const clamped = Number.isFinite(desired) ? Math.min(maxForTarget, Math.max(0, desired)) : 0;

  const next = { ...clean };
  if (clamped > 0) next[target] = clamped;
  else delete next[target];
  return next;
}

export function formatFoodPreferenceBreakdown(breakdown, options = []) {
  const clean = sanitizeFoodBreakdown(breakdown, options);
  const entries = [];
  const seen = new Set();
  const cleanOpts = parseFoodPreferenceOptions(options);
  for (const opt of cleanOpts) {
    if (clean[opt] > 0) {
      entries.push([opt, clean[opt]]);
      seen.add(opt);
    }
  }
  for (const [k, v] of Object.entries(clean)) {
    if (!seen.has(k) && v > 0) entries.push([k, v]);
  }
  if (entries.length === 0) return "";
  if (entries.length === 1 && entries[0][1] === 1) return entries[0][0];
  return entries.map(([label, count]) => `${count} ${label}`).join(", ");
}

export function aggregateFoodPreferenceTotals(bookings = []) {
  const totals = {};
  for (const b of bookings) {
    if (!b || typeof b !== "object") continue;
    const breakdown = b.foodPreferenceBreakdown;
    if (breakdown && typeof breakdown === "object" && sumFoodBreakdown(breakdown) > 0) {
      for (const [label, rawCount] of Object.entries(breakdown)) {
        const count = Math.floor(Number(rawCount));
        if (!Number.isFinite(count) || count <= 0) continue;
        const cleanLabel = String(label).trim().slice(0, 32);
        if (!cleanLabel) continue;
        totals[cleanLabel] = (totals[cleanLabel] || 0) + count;
      }
    } else if (b.foodPreference) {
      const label = String(b.foodPreference).trim().slice(0, 32);
      const count = normalizeEventGuests(b.guests || 1);
      if (label) totals[label] = (totals[label] || 0) + count;
    }
  }
  return totals;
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

export function sanitizePassSelection(selection, tiers = []) {
  if (!selection || typeof selection !== "object") return {};
  const list = normalizeEventPassTiers(tiers);
  const allowed = new Set(list.map((t) => t.id));
  const out = {};
  for (const [id, rawQty] of Object.entries(selection)) {
    if (!allowed.has(id)) continue;
    const qty = Math.floor(Number(rawQty));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    out[id] = Math.min(50, qty);
  }
  return out;
}

export function computeEventPassBill(selection, tiers = []) {
  const list = normalizeEventPassTiers(tiers);
  const clean = sanitizePassSelection(selection, list);
  let totalAmount = 0;
  let totalGuests = 0;
  let totalPasses = 0;
  let flexGuests = 0;
  const fixedFoodBreakdown = {};
  const lines = [];

  for (const tier of list) {
    const qty = clean[tier.id] || 0;
    if (qty <= 0) continue;
    const lineGuests = qty * tier.guests;
    const lineAmount = qty * tier.price;
    totalPasses += qty;
    totalGuests += lineGuests;
    totalAmount += lineAmount;
    if (tier.foodType) {
      fixedFoodBreakdown[tier.foodType] = (fixedFoodBreakdown[tier.foodType] || 0) + lineGuests;
    } else {
      flexGuests += lineGuests;
    }
    lines.push({ ...tier, qty, lineGuests, lineAmount });
  }

  return {
    selection: clean,
    lines,
    totalPasses,
    guests: totalGuests,
    totalAmount,
    fixedFoodBreakdown,
    flexGuests,
  };
}

export function formatPassSummary(selection, tiers = []) {
  const { lines } = computeEventPassBill(selection, tiers);
  if (lines.length === 0) return "";
  return lines.map((l) => `${l.qty}× ${l.label}`).join(", ");
}

export function mergeFoodBreakdowns(...breakdowns) {
  const out = {};
  for (const b of breakdowns) {
    if (!b || typeof b !== "object") continue;
    for (const [key, raw] of Object.entries(b)) {
      const n = Math.floor(Number(raw));
      if (!Number.isFinite(n) || n <= 0) continue;
      const k = String(key).trim().slice(0, 32);
      if (!k) continue;
      out[k] = (out[k] || 0) + n;
    }
  }
  return out;
}

export function formatEventPriceSummary(event = {}) {
  if (event?.passPricingEnabled !== false) {
    const tiers = normalizeEventPassTiers(event?.passTiers);
    return tiers
      .map((t) => `${t.label.replace(/\s*Entry\s*/i, " ").replace(/\s+/g, " ").trim()} ₹${t.price}`)
      .join(" · ");
  }
  const price = Number(event?.pricePerGuest) || 0;
  return price > 0 ? `₹${price}/guest` : "Free Entry";
}

export function computeVenueAdvance({ event, totalAmount, guests }) {
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (total <= 0) {
    return { required: false, advanceAmount: 0, balanceAmount: 0, type: "flat" };
  }
  if (event?.venueAdvanceEnabled === false) {
    return { required: false, advanceAmount: 0, balanceAmount: total, type: "flat" };
  }
  const type = event?.venueAdvanceType === "per_guest" ? "per_guest" : "flat";
  const rawAmt = event?.venueAdvanceAmount !== undefined
    ? Number(event.venueAdvanceAmount)
    : DEFAULT_FEATURED_EVENT.venueAdvanceAmount;
  const baseAmt = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt) : 0;
  if (baseAmt <= 0) {
    return { required: false, advanceAmount: 0, balanceAmount: total, type };
  }
  const desired = type === "per_guest" ? baseAmt * normalizeEventGuests(guests) : baseAmt;
  const advanceAmount = Math.min(total, desired);
  const balanceAmount = Math.max(0, total - advanceAmount);
  return {
    required: advanceAmount > 0,
    advanceAmount,
    balanceAmount,
    type,
  };
}

export function getBookingPaymentAmounts(booking = {}) {
  const totalAmount = Math.max(0, Math.round(Number(booking?.totalAmount) || 0));
  const isVenueAdvance = booking?.paymentMethod === "venue_advance"
    || booking?.paymentStatus === "advance_pending"
    || booking?.paymentStatus === "advance_paid"
    || (Number(booking?.advanceAmount) > 0 && Number(booking?.advanceAmount) < totalAmount);
  if (!isVenueAdvance) {
    return {
      isVenueAdvance: false,
      totalAmount,
      payNowAmount: totalAmount,
      advanceAmount: 0,
      balanceAmount: booking?.paymentStatus === "paid" ? 0 : totalAmount,
    };
  }
  const rawAdv = Math.max(0, Math.round(Number(booking?.advanceAmount) || 0));
  const advanceAmount = Math.min(totalAmount, rawAdv);
  const balanceAmount = Math.max(0, totalAmount - advanceAmount);
  return {
    isVenueAdvance: advanceAmount > 0,
    totalAmount,
    payNowAmount: advanceAmount,
    advanceAmount,
    balanceAmount: booking?.paymentStatus === "paid" ? 0 : balanceAmount,
  };
}

export function buildEventUpiUrl({ upiId, restaurantName, amount, bookingId }) {
  if (!upiId) return "";
  const am = Math.max(0, Math.round((Number(amount) || 0) * 100) / 100);
  const ref = String(bookingId || "").replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase();
  const note = ref ? `Event ${ref}` : "Event Booking";
  return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(restaurantName || "Eat & Park")}&am=${am}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export function isDirectEventBookingUrl(loc) {
  if (!loc) return false;
  const path = String(loc.pathname || "").replace(/\/+$/, "").toLowerCase();
  if (path === "/event" || path === "/book-event") return true;
  try {
    const params = new URLSearchParams(loc.search || "");
    const evParam = String(params.get("event") || "").toLowerCase();
    const viewParam = String(params.get("view") || "").toLowerCase();
    return evParam === "book" || evParam === "1" || evParam === "true" || viewParam === "event";
  } catch {
    return false;
  }
}

export function getEventBookingShareUrl(origin) {
  const base = String(origin || "").replace(/\/+$/, "");
  return base ? `${base}/event` : "/event";
}

export function buildEventShareMessage(event = {}, shareUrl = "") {
  const lines = [
    `🎉 *${event?.title || "Special Event"}*`,
  ];
  if (event?.subtitle) lines.push(event.subtitle);
  const when = [event?.date, event?.time].filter(Boolean).join(" · ");
  if (when) lines.push(`📅 ${when}`);
  if (event?.passPricingEnabled !== false) {
    const tiers = normalizeEventPassTiers(event?.passTiers);
    lines.push(`🎟️ Entry Passes:`);
    for (const tier of tiers) {
      lines.push(`• ${tier.label}: ₹${tier.price}${tier.guests > 1 ? ` (${tier.guests} guests)` : ""}`);
    }
  } else {
    const price = Number(event?.pricePerGuest) || 0;
    lines.push(price > 0 ? `🎟️ Entry: ₹${price}/guest` : "🎟️ Free Entry Pass");
  }
  if (shareUrl) {
    lines.push("", `👉 Direct Book Now:`, shareUrl);
  }
  return lines.join("\n");
}

export function buildEventWhatsAppText(booking, utr = "") {
  const isEvent = booking?.type === "event"
    || (!booking?.type && Boolean(booking?.eventTitle || booking?.totalAmount != null));
  const payAmounts = getBookingPaymentAmounts(booking);
  const payLabel = booking.paymentStatus === "paid"
    ? "PAID"
    : booking.paymentStatus === "advance_paid"
      ? `ADVANCE PAID (₹${payAmounts.advanceAmount} paid, ₹${payAmounts.balanceAmount} due at venue)`
      : booking.paymentStatus === "advance_pending"
        ? `MIN. ADVANCE SENT (₹${payAmounts.advanceAmount} now, ₹${payAmounts.balanceAmount} due at venue)`
        : booking.paymentStatus === "payment_initiated"
          ? "UPI PAYMENT SENT (Verify)"
          : "PAY AT VENUE";
  const lines = [
    isEvent
      ? `🎉 *EVENT BOOKING REQUEST*`
      : booking?.type === "party"
        ? `🎊 *PARTY BOOKING REQUEST*`
        : `🍽️ *TABLE BOOKING REQUEST*`,
    `Booking ID: ${booking.id}`,
  ];
  if (isEvent) lines.push(`Event: ${booking.eventTitle || "Special Event"}`);
  if (!isEvent && booking.table) lines.push(`Table: Table ${booking.table}`);
  lines.push(
    `Name: ${booking.name}`,
    `Phone: ${booking.phone}`,
    `Date & Time: ${booking.date} at ${booking.time}`,
    `Guests: ${booking.guests}`,
  );
  const foodPrefLabel = booking.foodPreference || formatFoodPreferenceBreakdown(booking.foodPreferenceBreakdown);
  if (foodPrefLabel) lines.push(`Food Preference: ${foodPrefLabel}`);
  if (isEvent) {
    if (booking.passSummary) {
      lines.push(
        `Passes: ${booking.passSummary}`,
        `Total Bill: *₹${Number(booking.totalAmount) || 0}*`,
        `Payment: ${payLabel}`,
      );
    } else {
      lines.push(
        `Bill: ₹${Number(booking.pricePerGuest) || 0} x ${booking.guests} = *₹${Number(booking.totalAmount) || 0}*`,
        `Payment: ${payLabel}`,
      );
    }
    if (payAmounts.isVenueAdvance && payAmounts.balanceAmount > 0) {
      lines.push(`Advance Now: ₹${payAmounts.advanceAmount} | Balance at Venue: ₹${payAmounts.balanceAmount}`);
    }
  }
  const refUtr = utr || booking.utr || "";
  if (refUtr) lines.push(`UTR / Ref: ${refUtr}`);
  if (booking.notes) lines.push(`Notes: ${booking.notes}`);
  return lines.join("\n");
}

function pdfAscii(value) {
  return String(value ?? "")
    .replace(/₹/g, "Rs. ")
    .replace(/[–—]/g, "-")
    .replace(/·/g, "|")
    .replace(/×/g, "x")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pdfEsc(value) {
  return pdfAscii(value).replace(/([\\()])/g, "\\$1");
}

function wrapText(text, maxChars = 66) {
  const clean = pdfAscii(text);
  if (!clean) return [];
  const words = clean.split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!line) {
      line = word.slice(0, maxChars);
    } else if ((line + " " + word).length <= maxChars) {
      line += " " + word;
    } else {
      lines.push(line);
      line = word.slice(0, maxChars);
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function buildBookingReceiptPdf(booking = {}, restaurant = {}, opts = {}) {
  const isEvent = booking?.type === "event"
    || (!booking?.type && Boolean(booking?.eventTitle || booking?.totalAmount != null));
  const isParty = booking?.type === "party";
  const restName = restaurant?.name || "Eat & Park Restaurant";
  const restAddress = restaurant?.address || "";
  const restPhones = Array.isArray(restaurant?.phones) ? restaurant.phones.join(" / ") : (restaurant?.phone || "");
  const utr = String(opts.utr ?? booking?.utr ?? "").trim();

  const payAmounts = getBookingPaymentAmounts(booking);
  const statusLabel = booking?.paymentStatus === "paid"
    ? "PAID & CONFIRMED"
    : booking?.paymentStatus === "advance_paid"
      ? "ADVANCE PAID (BALANCE AT VENUE)"
      : booking?.paymentStatus === "advance_pending"
        ? "MIN. ADVANCE PENDING (VERIFICATION)"
        : booking?.paymentStatus === "payment_initiated"
          ? "UPI PAYMENT SENT (VERIFICATION PENDING)"
          : isEvent
            ? (Number(booking?.totalAmount) > 0 ? "PAY AT VENUE (PENDING)" : "FREE PASS (PENDING)")
            : String(booking?.status || "PENDING").toUpperCase();

  const heading = isEvent
    ? "EVENT BOOKING RECEIPT"
    : isParty
      ? "PARTY BOOKING RECEIPT"
      : "TABLE BOOKING RECEIPT";

  const cmds = [];
  const rectFill = (x, y, w, h, r, g, b) => {
    cmds.push(`q ${r} ${g} ${b} rg ${x} ${y} ${w} ${h} re f Q`);
  };
  const rectStroke = (x, y, w, h, r, g, b, lw = 0.8) => {
    cmds.push(`q ${lw} w ${r} ${g} ${b} RG ${x} ${y} ${w} ${h} re S Q`);
  };
  const line = (x1, y1, x2, y2, r = 0.85, g = 0.82, b = 0.78, lw = 0.7) => {
    cmds.push(`q ${lw} w ${r} ${g} ${b} RG ${x1} ${y1} m ${x2} ${y2} l S Q`);
  };
  const text = (str, x, y, size = 11, bold = false, r = 0.08, g = 0.09, b = 0.12) => {
    cmds.push(`q ${r} ${g} ${b} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${pdfEsc(str)}) Tj ET Q`);
  };
  const textRight = (str, rightX, y, size = 11, bold = false, r = 0.08, g = 0.09, b = 0.12) => {
    const clean = pdfAscii(str);
    const estWidth = clean.length * size * (bold ? 0.56 : 0.51);
    text(clean, Math.max(50, rightX - estWidth), y, size, bold, r, g, b);
  };

  // Outer card
  rectStroke(36, 40, 523, 762, 0.88, 0.83, 0.76, 1.0);

  // Header banner
  rectFill(36, 706, 523, 96, 0.62, 0.07, 0.22);
  rectFill(36, 700, 523, 6, 0.96, 0.62, 0.04);
  text(restName, 56, 766, 22, true, 1, 1, 1);
  if (restAddress) text(restAddress.slice(0, 74), 56, 744, 10, false, 1, 0.93, 0.88);
  if (restPhones) text(`Phone: ${restPhones}`, 56, 726, 10, false, 1, 0.93, 0.88);
  textRight(heading, 540, 768, 10, true, 1, 0.92, 0.55);

  // Booking ID & Date strip
  let y = 668;
  text("BOOKING ID", 56, y, 9, true, 0.45, 0.45, 0.48);
  text(booking?.id || "-", 56, y - 16, 13, true, 0.08, 0.09, 0.12);
  textRight("STATUS", 540, y, 9, true, 0.45, 0.45, 0.48);
  textRight(statusLabel, 540, y - 16, 10, true, 0.76, 0.25, 0.05);

  y -= 34;
  line(56, y, 540, y);

  // Details rows
  y -= 28;
  const addRow = (label, value, bold = false) => {
    const valStr = pdfAscii(value);
    if (!valStr) return;
    text(label, 56, y, 11, false, 0.35, 0.37, 0.41);
    const wrapped = wrapText(valStr, 46);
    if (wrapped.length <= 1) {
      textRight(valStr, 540, y, 11, bold, 0.08, 0.09, 0.12);
      y -= 22;
    } else {
      wrapped.forEach((ln, idx) => {
        textRight(ln, 540, y - idx * 15, 10.5, bold, 0.08, 0.09, 0.12);
      });
      y -= wrapped.length * 15 + 10;
    }
  };

  if (isEvent) addRow("Event", booking?.eventTitle || "Special Event", true);
  if (!isEvent && booking?.table) addRow("Table", `Table ${booking.table}`, true);
  addRow("Guest Name", booking?.name || "-", true);
  addRow("Phone", booking?.phone || "-");
  addRow("Date", booking?.date || "-");
  addRow("Arrival Time", booking?.time || "-");
  addRow("Guests / Passes", String(booking?.guests || 1), true);
  const foodPrefLabel = booking?.foodPreference || formatFoodPreferenceBreakdown(booking?.foodPreferenceBreakdown);
  if (foodPrefLabel) {
    addRow("Food Preference", foodPrefLabel, true);
  }
  if (isEvent && booking?.passSummary) {
    addRow("Passes", booking.passSummary, true);
  }
  if (booking?.notes) {
    addRow("Special Notes", booking.notes);
  }
  if (utr) {
    addRow("UTR / Ref No.", utr, true);
  }

  // Bill summary box (for events)
  if (isEvent) {
    const pricePerGuest = Number(booking?.pricePerGuest) || 0;
    const guests = Number(booking?.guests) || 1;
    const totalAmount = Number(booking?.totalAmount) || 0;
    const hasAdvance = payAmounts.isVenueAdvance && payAmounts.advanceAmount > 0 && payAmounts.advanceAmount < totalAmount;
    const payMode = booking?.paymentMethod === "venue_advance"
      ? "Pay at Venue (Min. Advance Paid/Due Now)"
      : booking?.paymentMethod === "upi"
        ? "UPI Payment"
        : "Pay at Venue";

    y -= 10;
    const boxTop = y;
    const boxHeight = hasAdvance ? 138 : 104;
    rectFill(56, boxTop - boxHeight, 484, boxHeight, 1, 0.97, 0.93);
    rectStroke(56, boxTop - boxHeight, 484, boxHeight, 0.99, 0.84, 0.67, 1.0);

    text("BILL SUMMARY", 72, boxTop - 22, 10, true, 0.6, 0.2, 0.07);
    text(
      booking?.passSummary
        ? `Entry Passes (${guests} guest${guests > 1 ? "s" : ""})`
        : pricePerGuest > 0
          ? `Entry Charge (Rs. ${pricePerGuest} x ${guests} guest${guests > 1 ? "s" : ""})`
          : `Free Event Pass (${guests} guest${guests > 1 ? "s" : ""})`,
      72,
      boxTop - 44,
      11,
      false,
      0.22,
      0.25,
      0.32,
    );
    textRight(`Rs. ${totalAmount}`, 524, boxTop - 44, 11, true, 0.08, 0.09, 0.12);
    line(72, boxTop - 58, 524, boxTop - 58, 0.94, 0.78, 0.58, 0.8);
    if (hasAdvance) {
      text("TOTAL BILL", 72, boxTop - 78, 11.5, true, 0.08, 0.09, 0.12);
      textRight(`Rs. ${totalAmount}`, 524, boxTop - 78, 12.5, true, 0.08, 0.09, 0.12);
      text(
        booking?.paymentStatus === "paid" || booking?.paymentStatus === "advance_paid"
          ? "ADVANCE PAID"
          : "MIN. ADVANCE DUE NOW",
        72,
        boxTop - 97,
        10.5,
        true,
        0.08,
        0.5,
        0.24,
      );
      textRight(`Rs. ${payAmounts.advanceAmount}`, 524, boxTop - 97, 11.5, true, 0.08, 0.5, 0.24);
      text("BALANCE AT VENUE", 72, boxTop - 115, 10.5, true, 0.76, 0.25, 0.05);
      textRight(`Rs. ${payAmounts.balanceAmount}`, 524, boxTop - 115, 11.5, true, 0.76, 0.25, 0.05);
      text(`Payment Method: ${payMode}`, 72, boxTop - 130, 9.5, false, 0.42, 0.45, 0.5);
    } else {
      text("TOTAL PAYABLE", 72, boxTop - 80, 13, true, 0.08, 0.09, 0.12);
      textRight(`Rs. ${totalAmount}`, 524, boxTop - 80, 16, true, 0.88, 0.22, 0.27);
      text(`Payment Method: ${payMode}`, 72, boxTop - 96, 9.5, false, 0.42, 0.45, 0.5);
    }

    y = boxTop - boxHeight - 24;
  } else {
    y -= 10;
    line(56, y, 540, y);
    y -= 24;
    text("Thank you for reserving with us! Staff will confirm your booking shortly.", 56, y, 10.5, false, 0.35, 0.37, 0.41);
  }

  // Footer
  line(56, 92, 540, 92);
  text("Please present this receipt at the venue reception during arrival.", 56, 74, 9.5, true, 0.35, 0.37, 0.41);
  const createdLabel = new Date(Number(booking?.createdAt) || Date.now()).toLocaleString("en-IN");
  text(`Booked: ${createdLabel}`, 56, 58, 8.5, false, 0.48, 0.5, 0.54);
  textRight(`Generated: ${new Date().toLocaleDateString("en-IN")}`, 540, 58, 8.5, false, 0.48, 0.5, 0.54);

  const content = cmds.join("\n") + "\n";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((obj, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
    + offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
    + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: "application/pdf" });
}

export function downloadBookingReceipt(booking, restaurant = {}, opts = {}) {
  const blob = buildBookingReceiptPdf(booking, restaurant, opts);
  const safeId = String(booking?.id || "booking").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "booking";
  const fileName = `EatAndPark_Receipt_${safeId}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return fileName;
}

export function loadSavedBookings() {
  try {
    const raw = localStorage.getItem(EVENT_BOOKINGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((b) => b && typeof b === "object" && b.id)
      : [];
  } catch {
    return [];
  }
}

export function saveLocalBooking(booking) {
  const current = loadSavedBookings();
  if (!booking || !booking.id) return current;
  const existingIdx = current.findIndex((b) => b.id === booking.id);
  let next;
  if (existingIdx >= 0) {
    next = [...current];
    next[existingIdx] = { ...next[existingIdx], ...booking };
  } else {
    next = [...current, booking];
  }
  next = next
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
    .slice(-30);
  try {
    localStorage.setItem(EVENT_BOOKINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode errors
  }
  return next;
}
