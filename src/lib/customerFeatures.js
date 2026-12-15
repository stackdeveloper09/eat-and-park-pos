import { outstandingDue } from "./billing";

export const normalizeCustomerPhone = value => {
  const digits = String(value || "").replace(/\D/g, "");
  const phone = digits.slice(-10);
  return phone.length === 10 ? phone : "";
};

export const isCustomerDueOrder = order => (
  Boolean(order)
  && !order.partyId
  && order.status !== "cancelled"
  && !order.paid
  && ["due", "partial"].includes(String(order.paymentStatus || "").toLowerCase())
  && outstandingDue(order) > 0
);

export const customerDueOrdersByPhone = orders => {
  const result = new Map();
  (Array.isArray(orders) ? orders : []).forEach(order => {
    if (!isCustomerDueOrder(order)) return;
    const phone = normalizeCustomerPhone(order.duePhone || order.customer?.phone || order.phone);
    if (!phone) return;
    const list = result.get(phone) || [];
    list.push(order);
    result.set(phone, list);
  });
  const timestamp = value => {
    if (typeof value === "number") return value;
    if (typeof value?.toMillis === "function") return value.toMillis();
    if (typeof value?.seconds === "number") return value.seconds * 1000;
    return Number(value) || 0;
  };
  result.forEach(list => list.sort((a, b) => (
    timestamp(a.dueAt || a.createdAt) - timestamp(b.dueAt || b.createdAt)
  )));
  return result;
};

export const customerDueSettlementPatch = (order, mode, paidAt, paidBy) => {
  const due = outstandingDue(order);
  const amountPaid = Math.max(0, Number(order.amountPaid ?? order.advanceReceived) || 0);
  const previous = order.duePaymentSplit || order.paymentSplit || {};
  const previousMode = String(order.duePaymentMode || order.payment || "cash").toLowerCase();
  const cash = Number.isFinite(Number(previous.cash))
    ? Math.max(0, Number(previous.cash))
    : previousMode === "cash" ? amountPaid : 0;
  const online = Number.isFinite(Number(previous.online))
    ? Math.max(0, Number(previous.online))
    : previousMode === "upi" ? amountPaid : 0;
  const card = Number.isFinite(Number(previous.card))
    ? Math.max(0, Number(previous.card))
    : previousMode === "card" ? amountPaid : 0;
  const tenders = {
    cash: cash + (mode === "cash" ? due : 0),
    online: online + (mode === "upi" ? due : 0),
    card,
  };
  const activeModes = [tenders.cash, tenders.online, tenders.card].filter(value => value > 0).length;

  return {
    paid: true,
    paymentStatus: "paid",
    paidAt,
    paidBy: paidBy || "",
    settledFromDue: true,
    duePaymentMode: activeModes > 1 ? "split" : mode,
    settlementPaymentMode: mode,
    settlementAmount: (Number(order.settlementAmount) || 0) + due,
    paymentSplit: { cash, online, card },
    amountPaid: amountPaid + due,
    advanceReceived: amountPaid + due,
    amountDue: 0,
    dueAmount: 0,
    duePaymentSplit: tenders,
  };
};
