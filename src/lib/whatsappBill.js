/**
 * Cleans spaces, hyphens, and leading +91 / 0 from an Indian mobile number
 * and validates that it is a 10-digit Indian mobile number (starts with 6-9).
 */
export function cleanIndianWhatsAppNumber(raw) {
  const cleaned = String(raw || "").trim();
  if (!cleaned) {
    return { digits: "", valid: false, error: "Please enter a 10-digit WhatsApp number." };
  }
  const onlyDigits = cleaned.replace(/\D/g, "");
  const normalized = onlyDigits.length === 12 && onlyDigits.startsWith("91")
    ? onlyDigits.slice(2)
    : onlyDigits.length === 11 && onlyDigits.startsWith("0")
      ? onlyDigits.slice(1)
      : onlyDigits;

  if (!/^[6-9]\d{9}$/.test(normalized)) {
    return {
      digits: normalized,
      valid: false,
      error: "Enter a valid 10-digit Indian mobile number.",
    };
  }
  return { digits: normalized, valid: true, error: "" };
}

/**
 * Formats a clean plain-text bill receipt for WhatsApp (`wa.me`).
 * Pure display formatter — never mutates stored order totals.
 */
export function formatWhatsAppBillText(order = {}) {
  const rawId = String(order.id || "").trim();
  const billNo = rawId ? (rawId.startsWith("o") && rawId.length > 1 ? rawId.slice(1, 9) : rawId.slice(0, 8)).toUpperCase() : "ORDER";

  const when = order.createdAt
    ? new Date(Number(order.createdAt) || order.createdAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  const fulfillment = String(order.fulfillmentMode || "").toLowerCase();
  const orderTypeLabel = order.orderType === "parcel"
    ? (fulfillment === "delivery" ? "Delivery" : "Takeaway")
    : `Dine-in${order.table ? ` (Table ${order.table})` : ""}`;

  const money = (value) => {
    const num = Number(value) || 0;
    return `₹${num.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  };

  const lines = [
    "Eat & Park",
    `Bill No.: #${billNo}`,
    `Date & Time: ${when}`,
    `Order Type: ${orderTypeLabel}`,
    "------------------------",
  ];

  const items = Array.isArray(order.items) ? order.items : [];
  items.forEach((item) => {
    const qty = Number(item?.qty) || 0;
    const price = Number(item?.price) || 0;
    const portion = item?.portion ? ` (${item.portion})` : "";
    lines.push(`${item?.name || "Item"}${portion} x ${qty} = ${money(qty * price)}`);
  });

  lines.push("------------------------");

  const subtotal = order.subtotal != null
    ? Number(order.subtotal) || 0
    : items.reduce((sum, item) => sum + (Number(item?.qty) || 0) * (Number(item?.price) || 0), 0);
  const gstAmount = Number(order.gstAmount ?? order.gst) || 0;
  const discountAmount = (Number(order.billDiscount ?? order.discount) || 0)
    + (Number(order.cashDiscount) || 0)
    + (Number(order.settleDiscount) || 0);
  const grandTotal = order.finalTotal != null ? Number(order.finalTotal) || 0 : Math.max(0, subtotal - discountAmount + gstAmount);

  lines.push(`Subtotal: ${money(subtotal)}`);
  if (gstAmount > 0) lines.push(`GST/Tax: ${money(gstAmount)}`);
  if (discountAmount > 0) lines.push(`Discount: -${money(discountAmount)}`);
  lines.push(`Grand Total: ${money(grandTotal)}`);

  const modeRaw = String(order.payment || order.settlementPaymentMode || "").trim().toLowerCase();
  if (modeRaw) {
    const modeLabel = modeRaw === "upi"
      ? "UPI"
      : modeRaw === "cash"
        ? "Cash"
        : modeRaw === "card"
          ? "Card"
          : modeRaw === "split"
            ? "Split (Cash + UPI)"
            : modeRaw.toUpperCase();
    lines.push(`Payment Mode: ${modeLabel}`);
  }

  lines.push("");
  lines.push("Thank you for dining with Eat & Park!");

  return lines.join("\n");
}

export function buildWhatsAppBillUrl(phone10, billText) {
  return `https://wa.me/91${phone10}?text=${encodeURIComponent(billText)}`;
}
