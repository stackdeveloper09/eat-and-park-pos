function amountOf(entry) {
  const amount = Number(entry?.amount);
  return Number.isFinite(amount) ? amount : 0;
}

function isApproved(status) {
  return String(status || "").toLowerCase() === "approved";
}

function paymentRequestMap(paymentRequests) {
  return new Map(paymentRequests.map((request) => [request.id, request]));
}

function isConfirmedPayment(payment, requestsById) {
  const request = requestsById.get(payment.paymentRequestId);
  const status = String(payment.status || "").trim().toLowerCase();
  if (request?.confirmationRequired === true) {
    return String(request.status || "").toLowerCase() === "confirmed";
  }
  if (status === "awaiting vendor confirmation") {
    return ["approved", "confirmed"].includes(String(request?.status || "").toLowerCase());
  }
  return !status || ["approved", "confirmed", "paid"].includes(status);
}

function dateOf(entry) {
  if (typeof entry?.date === "string" && entry.date) return entry.date;
  const timestamp = Number(entry?.createdAt) || 0;
  return timestamp ? new Date(timestamp).toISOString().slice(0, 10) : "";
}

export function getConfirmedVendorPayments(payments = [], paymentRequests = []) {
  const requestsById = paymentRequestMap(paymentRequests);
  return payments.filter((payment) => isConfirmedPayment(payment, requestsById));
}

export function getConfirmedVendorPaymentTotal(payments = [], paymentRequests = []) {
  return getConfirmedVendorPayments(payments, paymentRequests)
    .reduce((sum, entry) => sum + amountOf(entry), 0);
}

export function calculateVendorDue({
  openingDue = 0,
  expenses = [],
  requirements = [],
  payments = [],
  paymentRequests = [],
} = {}) {
  const legacyPurchases = expenses
    .filter((entry) => entry.mode === "credit")
    .reduce((sum, entry) => sum + amountOf(entry), 0);
  const approvedRequirements = requirements
    .filter((entry) => isApproved(entry.status))
    .reduce((sum, entry) => sum + amountOf(entry), 0);
  const paid = getConfirmedVendorPaymentTotal(payments, paymentRequests);
  return (Number(openingDue) || 0) + legacyPurchases + approvedRequirements - paid;
}

export function buildVendorLedger({
  openingDue = 0,
  expenses = [],
  requirements = [],
  payments = [],
  paymentRequests = [],
} = {}) {
  const requestsById = paymentRequestMap(paymentRequests);
  const transactions = [
    ...expenses
      .filter((entry) => entry.mode === "credit")
      .map((entry) => ({
        ...entry,
        date: dateOf(entry),
        createdAt: Number(entry.createdAt) || 0,
        kind: "purchase",
        description: entry.category || "Credit purchase",
        delta: amountOf(entry),
      })),
    ...requirements
      .filter((entry) => isApproved(entry.status))
      .map((entry) => ({
        ...entry,
        date: dateOf(entry),
        createdAt: Number(entry.createdAt) || 0,
        kind: "purchase",
        description: (entry.items || []).map((item) => item.name).filter(Boolean).join(", ")
          || entry.description || "Approved stock requirement",
        delta: amountOf(entry),
      })),
    ...payments.map((entry) => {
      const request = requestsById.get(entry.paymentRequestId);
      const confirmed = isConfirmedPayment(entry, requestsById);
      const requestStatus = String(request?.status || "").toLowerCase();
      const paymentStatus = request?.confirmationRequired === true
        ? requestStatus === "confirmed" ? "Confirmed" : requestStatus === "disputed" ? "Disputed" : "Awaiting confirmation"
        : entry.status || "Confirmed";
      return {
        ...entry,
        date: dateOf(entry),
        createdAt: Number(entry.createdAt) || 0,
        kind: "payment",
        description: entry.note || "Vendor payment",
        paymentStatus,
        delta: confirmed ? -amountOf(entry) : 0,
      };
    }),
  ].sort((left, right) => left.date.localeCompare(right.date)
    || left.createdAt - right.createdAt
    || String(left.id || "").localeCompare(String(right.id || "")));

  let balance = Number(openingDue) || 0;
  return transactions.map((transaction) => {
    balance += transaction.delta;
    return { ...transaction, balance };
  });
}
