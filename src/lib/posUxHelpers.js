/**
 * Combines preset kitchen notes, custom kitchenNote, and legacy item note
 * into a single deduplicated display string for KOT boards and printed tickets.
 */
export function formatItemKitchenNotes(item) {
  const parts = [];
  const seen = new Set();

  const pushTokens = (raw) => {
    String(raw || "")
      .split(/\s*·\s*/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        const key = part.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        parts.push(part);
      });
  };

  if (Array.isArray(item?.selectedKitchenNotes)) {
    item.selectedKitchenNotes.forEach(pushTokens);
  }
  pushTokens(item?.kitchenNote);
  pushTokens(item?.note);

  return parts.join(" · ");
}

/**
 * Formats an itemized digital receipt string for WhatsApp, SMS, or Web Share.
 * Does not recalculate or mutate stored order totals.
 */
export function buildShareReceiptText(order = {}, restaurantName = "Eat & Park Restaurant") {
  const orderId = String(order.id || "").slice(1, 9).toUpperCase() || "ORDER";
  const isParcel = order.orderType === "parcel";
  const serviceLabel = isParcel ? "Parcel / Takeaway" : `Table ${order.table || "-"}`;
  const when = order.createdAt
    ? new Date(Number(order.createdAt) || order.createdAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  const isDue = (order.paymentStatus === "due" || order.paymentStatus === "partial")
    && !order.paid
    && order.status !== "cancelled";
  const paymentStatusLabel = order.status === "cancelled"
    ? "CANCELLED"
    : order.paid
      ? `PAID${order.payment ? ` (${String(order.payment).toUpperCase()})` : ""}`
      : isDue
        ? "DUE"
        : "UNPAID";

  const money = (value) => {
    const num = Number(value) || 0;
    return `₹${num.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  };

  const lines = [
    `*${restaurantName}*`,
    `Bill #${orderId} · ${serviceLabel}`,
  ];
  if (when) lines.push(when);
  if (order.customer?.name) lines.push(`Customer: ${order.customer.name}`);
  lines.push("--------------------------------");

  const items = Array.isArray(order.items) ? order.items : [];
  items.forEach((it) => {
    const qty = Number(it?.qty) || 0;
    const price = Number(it?.price) || 0;
    const portion = it?.portion ? ` (${it.portion})` : "";
    lines.push(`${qty}x ${it?.name || "Item"}${portion} — ${money(qty * price)}`);
  });

  lines.push("--------------------------------");
  if (order.subtotal != null && Number(order.subtotal) !== Number(order.finalTotal)) {
    lines.push(`Subtotal: ${money(order.subtotal)}`);
  }
  if (Number(order.discount) > 0) {
    lines.push(`Discount: -${money(order.discount)}`);
  }
  if (Number(order.gst) > 0) {
    lines.push(`GST: ${money(order.gst)}`);
  }
  lines.push(`*Total: ${money(order.finalTotal)}*`);
  lines.push(`Payment Status: *${paymentStatusLabel}*`);
  lines.push("Thank you for dining with us!");

  return lines.join("\n");
}
