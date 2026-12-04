function dateFromTimestamp(timestamp) {
  const value = Number(timestamp) || 0;
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

export function vendorPaymentExpenseId(paymentId) {
  return `vendor-payment-${paymentId}`;
}

export function vendorPaymentExpenseData(payment, vendorName) {
  const reference = String(payment.reference || payment.utr || "").trim();
  return {
    date: payment.date || dateFromTimestamp(payment.createdAt),
    amount: Number(payment.amount) || 0,
    category: "Vendor Payment",
    vendorId: payment.vendorId,
    vendorName,
    mode: payment.mode || "cash",
    note: String(payment.note || "").trim(),
    reference,
    utr: reference,
    sourceId: payment.id,
    by: "Vendor payment",
    createdAt: Number(payment.createdAt) || 0,
  };
}
