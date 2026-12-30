export const EVENT_BOOKINGS_STORAGE_KEY = "eatpark_bookings";

export const DEFAULT_FOOD_PREFERENCE_PRESETS = [
  "Veg",
  "Non-Veg",
  "Both",
  "Jain",
  "Kids Menu",
];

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
  foodPreferenceEnabled: true,
  foodPreferenceOptions: "Veg, Non-Veg, Both",
  foodPreferenceNote: "",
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

export function normalizeFeaturedEvent(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_FEATURED_EVENT };
  const parsedPrice = Number(raw.pricePerGuest);
  const pricePerGuest = Number.isFinite(parsedPrice) && parsedPrice >= 0
    ? Math.min(100000, Math.round(parsedPrice))
    : DEFAULT_FEATURED_EVENT.pricePerGuest;
  const foodPreferenceEnabled = raw.foodPreferenceEnabled !== false;
  const rawOptions = raw.foodPreferenceOptions !== undefined
    ? String(raw.foodPreferenceOptions ?? "").trim()
    : DEFAULT_FEATURED_EVENT.foodPreferenceOptions;
  const foodPreferenceOptions = rawOptions
    ? parseFoodPreferenceOptions(rawOptions).join(", ")
    : "";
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
    foodPreferenceEnabled,
    foodPreferenceOptions: foodPreferenceOptions || (foodPreferenceEnabled ? DEFAULT_FEATURED_EVENT.foodPreferenceOptions : ""),
    foodPreferenceNote: String(raw.foodPreferenceNote ?? "").trim().slice(0, 140),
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
  const isEvent = booking?.type === "event"
    || (!booking?.type && Boolean(booking?.eventTitle || booking?.totalAmount != null));
  const payLabel = booking.paymentStatus === "paid"
    ? "PAID"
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
  if (booking.foodPreference) lines.push(`Food Preference: ${booking.foodPreference}`);
  if (isEvent) {
    lines.push(
      `Bill: ₹${Number(booking.pricePerGuest) || 0} x ${booking.guests} = *₹${Number(booking.totalAmount) || 0}*`,
      `Payment: ${payLabel}`,
    );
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

  const statusLabel = booking?.paymentStatus === "paid"
    ? "PAID & CONFIRMED"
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
  if (booking?.foodPreference) {
    addRow("Food Preference", booking.foodPreference, true);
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
    const payMode = booking?.paymentMethod === "upi" ? "UPI Payment" : "Pay at Venue";

    y -= 10;
    const boxTop = y;
    const boxHeight = 104;
    rectFill(56, boxTop - boxHeight, 484, boxHeight, 1, 0.97, 0.93);
    rectStroke(56, boxTop - boxHeight, 484, boxHeight, 0.99, 0.84, 0.67, 1.0);

    text("BILL SUMMARY", 72, boxTop - 22, 10, true, 0.6, 0.2, 0.07);
    text(
      pricePerGuest > 0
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
    text("TOTAL PAYABLE", 72, boxTop - 80, 13, true, 0.08, 0.09, 0.12);
    textRight(`Rs. ${totalAmount}`, 524, boxTop - 80, 16, true, 0.88, 0.22, 0.27);
    text(`Payment Method: ${payMode}`, 72, boxTop - 96, 9.5, false, 0.42, 0.45, 0.5);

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
