function amountOf(entry) {
  const amount = Number(entry?.amount);
  return Number.isFinite(amount) ? amount : 0;
}

function statusOf(entry) {
  return String(entry?.status || "").toLowerCase();
}

function isReceivedRequirement(requirement) {
  const status = statusOf(requirement);
  return status === "received" || status === "partial"
    || (status === "approved" && requirement.receiptRequired !== true);
}

function itemsAmountOf(items) {
  return items.reduce((sum, item) => {
    const total = item.total != null
      ? Number(item.total)
      : (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
    return sum + (Number.isFinite(total) ? total : 0);
  }, 0);
}

export function getVendorRequirementStatus(requirement) {
  return statusOf(requirement) === "approved" && requirement.receiptRequired !== true
    ? "Received"
    : requirement.status;
}

function receivedAmountOf(requirement) {
  if (requirement.receivedAmount != null) return amountOf({ amount: requirement.receivedAmount });
  if (Array.isArray(requirement.receivedItems)) return itemsAmountOf(requirement.receivedItems);
  if (requirement.amount != null) return amountOf(requirement);
  if (Array.isArray(requirement.items)) return itemsAmountOf(requirement.items);
  return amountOf(requirement);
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

function toMillisSafe(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateOf(entry) {
  if (typeof entry?.date === "string" && entry.date) return entry.date;
  const timestamp = toMillisSafe(entry?.createdAt);
  return timestamp ? new Date(timestamp).toISOString().slice(0, 10) : "";
}

function requirementDateOf(requirement) {
  return requirement.receivedDate || dateOf(requirement);
}

export function getConfirmedVendorPayments(payments = [], paymentRequests = []) {
  const requestsById = paymentRequestMap(paymentRequests);
  return payments.filter((payment) => isConfirmedPayment(payment, requestsById));
}

export function getConfirmedVendorPaymentTotal(payments = [], paymentRequests = []) {
  return getConfirmedVendorPayments(payments, paymentRequests)
    .reduce((sum, entry) => sum + amountOf(entry), 0);
}

export function getReceivedVendorRequirements(requirements = []) {
  return requirements.filter(isReceivedRequirement);
}

export function calculateVendorReceivedStockTotal(requirements = []) {
  return getReceivedVendorRequirements(requirements)
    .reduce((sum, requirement) => sum + receivedAmountOf(requirement), 0);
}

export function calculateVendorExpectedDue(requirements = []) {
  return requirements.reduce((sum, requirement) => {
    if (requirement.receiptRequired !== true
      || !["approved", "partial"].includes(statusOf(requirement))) return sum;
    const expectedAmount = amountOf({ amount: requirement.amount });
    const receivedAmount = statusOf(requirement) === "partial" ? receivedAmountOf(requirement) : 0;
    return sum + Math.max(0, expectedAmount - receivedAmount);
  }, 0);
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
  const receivedStock = calculateVendorReceivedStockTotal(requirements);
  const paid = getConfirmedVendorPaymentTotal(payments, paymentRequests);
  return (Number(openingDue) || 0) + legacyPurchases + receivedStock - paid;
}

export function calculateVendorLedgerSummary({
  openingDue = 0,
  expenses = [],
  requirements = [],
  payments = [],
  paymentRequests = [],
  from = "",
  to = "",
} = {}) {
  const inRange = (date) => (!from || date >= from) && (!to || date <= to);
  const throughEnd = (date) => !to || !date || date <= to;
  const rangeRequirements = requirements.filter((entry) => inRange(requirementDateOf(entry)));
  const rangePayments = getConfirmedVendorPayments(payments, paymentRequests)
    .filter((entry) => inRange(dateOf(entry)));
  const periodExpenses = expenses.filter((entry) => throughEnd(dateOf(entry)));
  const periodRequirements = requirements.filter((entry) => throughEnd(requirementDateOf(entry)));
  const periodPayments = getConfirmedVendorPayments(payments, paymentRequests)
    .filter((entry) => throughEnd(dateOf(entry)));

  return {
    received: calculateVendorReceivedStockTotal(rangeRequirements),
    paid: rangePayments.reduce((sum, entry) => sum + amountOf(entry), 0),
    due: calculateVendorDue({
      openingDue,
      expenses: periodExpenses,
      requirements: periodRequirements,
      payments: periodPayments,
      paymentRequests,
    }),
  };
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
    ...getReceivedVendorRequirements(requirements)
      .map((entry) => ({
        ...entry,
        amount: receivedAmountOf(entry),
        items: entry.receivedItems || entry.items || [],
        date: entry.receivedDate || dateOf(entry),
        createdAt: toMillisSafe(entry.receivedAt || entry.createdAt),
        kind: "purchase",
        description: (entry.items || []).map((item) => item.name).filter(Boolean).join(", ")
          || entry.description || "Approved stock requirement",
        delta: receivedAmountOf(entry),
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

export function openingBalanceForLedgerSlice(entries = [], fallbackOpeningDue = 0) {
  if (Array.isArray(entries) && entries.length > 0) {
    const first = entries[0];
    return (Number(first.balance) || 0) - (Number(first.delta) || 0);
  }
  return Number(fallbackOpeningDue) || 0;
}
