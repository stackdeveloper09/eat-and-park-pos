export const CUSTOMER_GST_PCT = 5;

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const nonNeg = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};

export function calcCustomerBillBreakdown({
  subtotal = 0,
  items,
  couponDiscount = 0,
  couponPct = 0,
  loyaltyDiscount = 0,
  vipDiscount = 0,
  gstRate = CUSTOMER_GST_PCT,
  deliveryFee = 0,
} = {}) {
  const computedSub = Array.isArray(items)
    ? items.reduce((sum, it) => sum + nonNeg(it?.price) * nonNeg(it?.qty), 0)
    : nonNeg(subtotal);
  const sub = round2(computedSub);
  const couponAmt = nonNeg(couponDiscount) > 0
    ? nonNeg(couponDiscount)
    : (nonNeg(couponPct) > 0 ? Math.round((sub * nonNeg(couponPct)) / 100) : 0);
  const discountTotal = round2(Math.min(sub, couponAmt + nonNeg(loyaltyDiscount) + nonNeg(vipDiscount)));
  const taxable = round2(Math.max(0, sub - discountTotal));
  const rate = nonNeg(gstRate);
  const cgst = round2((taxable * (rate / 2)) / 100);
  const sgst = round2((taxable * (rate / 2)) / 100);
  const gstAmount = round2(cgst + sgst);
  const delivery = round2(nonNeg(deliveryFee));
  const rawTotal = round2(taxable + gstAmount + delivery);
  const finalTotal = Math.round(rawTotal);
  const roundOff = round2(finalTotal - rawTotal);
  return {
    subtotal: sub,
    discountTotal,
    taxable,
    gstRate: rate,
    cgst,
    sgst,
    gstAmount,
    deliveryFee: delivery,
    roundOff,
    finalTotal,
  };
}

export function calcCustomerOrderBill(order, gstFallback = CUSTOMER_GST_PCT) {
  if (!order) {
    return calcCustomerBillBreakdown({ subtotal: 0, gstRate: gstFallback });
  }
  const hasRunning = Array.isArray(order.kots) && order.kots.some((k) => k?.isRunning);
  const items = Array.isArray(order.items) ? order.items : [];
  const itemsSub = round2(items.reduce((s, it) => s + nonNeg(it?.price) * nonNeg(it?.qty), 0));
  const subtotal = items.length > 0 ? itemsSub : nonNeg(order.subtotal);
  const billEditedByStaff = Boolean(order.billEditedAt);
  const effectiveGst = billEditedByStaff
    ? nonNeg(order.gstRate)
    : (Number(order.gstRate) > 0 ? Number(order.gstRate) : nonNeg(gstFallback));

  const staffBillDisc = nonNeg(order.billDiscount) > 0
    ? nonNeg(order.billDiscount)
    : (nonNeg(order.billDiscountPct) > 0 ? Math.round((subtotal * nonNeg(order.billDiscountPct)) / 100) : 0);
  const cashDiscount = nonNeg(order.cashDiscount);
  const settleDiscount = nonNeg(order.settleDiscount);

  let computed;
  if (billEditedByStaff) {
    computed = calcCustomerBillBreakdown({
      subtotal,
      couponDiscount: staffBillDisc,
      gstRate: effectiveGst,
      deliveryFee: nonNeg(order.deliveryFee),
    });
    const postDiscounts = round2(cashDiscount + settleDiscount);
    const hasSavedTotal = Number.isFinite(Number(order.finalTotal)) && order.finalTotal !== null && order.finalTotal !== "";
    const finalTotal = hasSavedTotal
      ? Math.round(nonNeg(order.finalTotal))
      : Math.max(0, Math.round(computed.finalTotal - postDiscounts));
    return {
      ...computed,
      discountTotal: round2(computed.discountTotal + postDiscounts),
      billDiscountPct: nonNeg(order.billDiscountPct),
      discountReason: String(order.discountReason || "").trim(),
      cashDiscount,
      settleDiscount,
      billEditedByStaff: true,
      finalTotal,
    };
  }

  const couponDiscount = Number(order.couponDiscountAmount) > 0
    ? Number(order.couponDiscountAmount)
    : (hasRunning ? 0 : nonNeg(order.billDiscount));
  const couponPct = Number(order.couponDiscountAmount) > 0 ? 0 : nonNeg(order.discount);

  computed = calcCustomerBillBreakdown({
    subtotal,
    couponDiscount,
    couponPct,
    loyaltyDiscount: nonNeg(order.loyaltyDiscount),
    vipDiscount: nonNeg(order.vipDiscount),
    gstRate: effectiveGst,
    deliveryFee: nonNeg(order.deliveryFee),
  });

  return {
    ...computed,
    billDiscountPct: nonNeg(order.billDiscountPct || order.discount),
    discountReason: String(order.discountReason || "").trim(),
    cashDiscount,
    settleDiscount,
    billEditedByStaff: false,
  };
}

export function isVegMenuItem(item) {
  if (!item) return true;
  const raw = item.veg !== undefined ? item.veg : item.isVeg;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
    if (["non-veg", "nonveg", "false", "0", "egg", "chicken", "mutton", "fish"].includes(clean)) return false;
    if (["veg", "vegetarian", "true", "1"].includes(clean)) return true;
  }
  return item.veg !== false && item.isVeg !== false;
}

export function formatItemRating(item) {
  const value = Number(item?.rating);
  if (!Number.isFinite(value) || value <= 0 || value > 5) return null;
  return `${value.toFixed(1)} ★`;
}

export const DISH_PREFERENCE_CHIPS = [
  "Less spicy",
  "No onion",
  "No garlic",
  "Extra butter",
  "Jain prep",
  "Crispy",
];

export const WAITER_QUICK_ACTIONS = [
  { id: "water", label: "Paani", icon: "💧", reason: "Water requested" },
  { id: "cutlery", label: "Cutlery", icon: "🍽️", reason: "Extra cutlery requested" },
  { id: "waiter", label: "Call Waiter", icon: "🛎️", reason: "Waiter assistance" },
  { id: "bill", label: "Bill laao", icon: "🧾", reason: "Bill requested at table" },
];

export function optimizeImageUrl(url, width = 480) {
  if (typeof url !== "string" || !url.trim()) return "";
  const trimmed = url.trim();
  if (!trimmed.includes("res.cloudinary.com/") || !trimmed.includes("/image/upload/")) {
    return trimmed;
  }
  const marker = "/image/upload/";
  const idx = trimmed.indexOf(marker);
  const after = trimmed.slice(idx + marker.length);
  if (/^(f_auto|q_auto|w_\d+|c_)/.test(after)) return trimmed;
  const safeWidth = Number.isInteger(width) && width > 0 ? Math.min(1200, width) : 480;
  return `${trimmed.slice(0, idx + marker.length)}f_auto,q_auto,w_${safeWidth},c_limit/${after}`;
}

export function formatOrderShortId(id, orderNumber) {
  if (orderNumber != null && String(orderNumber).trim() !== "") {
    return `#${String(orderNumber).trim().replace(/^#/, "")}`;
  }
  const clean = String(id || "").trim();
  if (!clean) return "#ORDER";
  const body = clean.startsWith("o") && clean.length > 5 ? clean.slice(1, 5) : clean.slice(0, 4);
  return `#${body.toUpperCase()}`;
}

export function getOrderMode(order) {
  if (!order) return "dine_in";
  if (order.fulfillmentMode === "delivery") return "delivery";
  if (order.fulfillmentMode === "takeaway") return "takeaway";
  if (order.orderType === "parcel") {
    const addr = String(order.customer?.address || "").trim();
    const notes = String(order.notes || "").trim();
    if (/takeaway/i.test(addr) || /^\[TAKEAWAY\]/i.test(notes)) return "takeaway";
    return addr && Number(order.table) === 0 ? "delivery" : "takeaway";
  }
  return "dine_in";
}

export function getTrackingSteps(order) {
  const mode = getOrderMode(order);
  if (mode === "delivery") {
    return [
      { id: "new", label: "Order Received", icon: "📝", desc: "Restaurant ne order accept kar liya hai" },
      { id: "preparing", label: "Cooking", icon: "👨‍🍳", desc: "Chef aapka khana fresh bana rahe hain" },
      { id: "ready", label: "Packed & Ready", icon: "✅", desc: "Order pack ho gaya, rider ke liye ready hai" },
      { id: "out_for_delivery", label: "Out for Delivery", icon: "🛵", desc: "Rider aapke order ke saath nikal chuka hai" },
      { id: "served", label: "Delivered", icon: "🎉", desc: "Order deliver ho gaya — enjoy your meal!" },
    ];
  }
  if (mode === "takeaway") {
    return [
      { id: "new", label: "Order Received", icon: "📝", desc: "Order kitchen mein bhej diya gaya hai" },
      { id: "preparing", label: "Preparing", icon: "👨‍🍳", desc: "Aapka parcel fresh taiyar ho raha hai" },
      { id: "ready", label: "Ready for Pickup", icon: "🛍️", desc: "Counter se apna order collect karein" },
      { id: "served", label: "Picked Up", icon: "🎉", desc: "Order complete — thank you!" },
    ];
  }
  return [
    { id: "new", label: "Order Received", icon: "📝", desc: "Kitchen ko aapka KOT mil gaya hai" },
    { id: "preparing", label: "Cooking Fresh", icon: "👨‍🍳", desc: "Chef aapki table ke liye garma-garam bana rahe hain" },
    { id: "ready", label: "Ready to Serve", icon: "🍽️", desc: "Bas table par aa raha hai!" },
    { id: "served", label: "Served at Table", icon: "🎉", desc: "Khane ka maza lein!" },
  ];
}

export function getRestaurantOpenStatus(date = new Date()) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
        .formatToParts(date)
        .map(({ type, value }) => [type, value]),
    );
    const hour = Number(parts.hour);
    const minute = Number(parts.minute);
    const mins = hour * 60 + minute;
    const isOpen = mins >= 11 * 60 && mins < 22 * 60;
    return {
      isOpen,
      label: isOpen ? "Open Now" : "Opens 11 AM",
      hoursText: "11 AM – 10 PM",
    };
  } catch {
    return { isOpen: true, label: "Open", hoursText: "11 AM – 10 PM" };
  }
}

export function toggleInstructionChip(currentNotes, chipLabel) {
  const cleanChip = String(chipLabel || "").trim();
  if (!cleanChip) return String(currentNotes || "");
  const parts = String(currentNotes || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const exists = parts.some((p) => p.toLowerCase() === cleanChip.toLowerCase());
  if (exists) {
    return parts.filter((p) => p.toLowerCase() !== cleanChip.toLowerCase()).join(", ");
  }
  return [...parts, cleanChip].join(", ");
}

export function hasInstructionChip(currentNotes, chipLabel) {
  const cleanChip = String(chipLabel || "").trim().toLowerCase();
  if (!cleanChip) return false;
  return String(currentNotes || "")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .includes(cleanChip);
}

export function getActiveCouponCandidates(coupons, subtotal, currentCoins, myOrderCount, todayKey) {
  const sub = Number(subtotal) || 0;
  const coins = Number(currentCoins) || 0;
  const orderCount = Number(myOrderCount) || 0;

  return (Array.isArray(coupons) ? coupons : [])
    .filter((c) => c && c.active && String(c.code || "").trim() !== "")
    .filter((c) => (!c.startDate || todayKey >= c.startDate) && (!c.endDate || todayKey <= c.endDate))
    .filter((c) => !(Number(c.usageLimit) > 0 && Number(c.usedCount) >= Number(c.usageLimit)))
    .map((c) => {
      const code = String(c.code).toUpperCase().trim();
      const discount = Number(c.discount) || 0;
      const min = Number(c.min) || 0;
      const minCoins = Number(c.minCoins) || 0;
      let reason = "";
      let eligible = true;

      if (c.firstOrderOnly && orderCount > 0) {
        eligible = false;
        reason = "First order only";
      } else if (minCoins > 0 && coins < minCoins) {
        eligible = false;
        reason = `${minCoins}+ coins needed`;
      } else if (sub < min) {
        eligible = false;
        reason = `Add ₹${Math.ceil(min - sub)} more`;
      }

      return {
        code,
        discount,
        min,
        eligible,
        reason,
        title: `${discount}% OFF${min > 0 ? ` above ₹${min}` : ""}`,
      };
    });
}
