export function splitPayment(total, cash) {
  const parsedTotal = Number(total);
  const amountDue = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  const parsedCash = Number(cash);
  const cashAmount = Number.isFinite(parsedCash) ? Math.min(amountDue, Math.max(0, parsedCash)) : 0;

  return { cash: cashAmount, online: amountDue - cashAmount };
}

export function calculateSplitTarget(total, advanceReceived = 0, remainingBalance = null) {
  const parsedTotal = Number(total);
  const amount = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  if (remainingBalance != null) {
    const parsedBalance = Number(remainingBalance);
    return Number.isFinite(parsedBalance) ? Math.min(amount, Math.max(0, parsedBalance)) : 0;
  }
  const parsedAdvance = Number(advanceReceived);
  return Number.isFinite(parsedAdvance) && parsedAdvance > 0
    ? Math.min(amount, parsedAdvance)
    : amount;
}

export function partialPayment(total, cash, online) {
  const parsedTotal = Number(total);
  const amountDue = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  const parsedCash = Number(cash);
  const cashAmount = Number.isFinite(parsedCash) ? Math.min(amountDue, Math.max(0, parsedCash)) : 0;
  const parsedOnline = Number(online);
  const onlineAmount = Number.isFinite(parsedOnline)
    ? Math.min(amountDue - cashAmount, Math.max(0, parsedOnline))
    : 0;

  return {
    cash: cashAmount,
    online: onlineAmount,
    received: cashAmount + onlineAmount,
    due: amountDue - cashAmount - onlineAmount,
  };
}

export function calculateAdvancePayment(total, input) {
  const parsedTotal = typeof total === "number" || typeof total === "string" ? Number(total) : NaN;
  const blankInput = input === "" || input == null;
  const parsedAdvance = blankInput ? 0 : typeof input === "number" || typeof input === "string" ? Number(input) : NaN;
  const valid = Number.isFinite(parsedTotal) && parsedTotal >= 0
    && Number.isFinite(parsedAdvance) && parsedAdvance >= 0 && parsedAdvance <= parsedTotal;
  const totalCents = Number.isFinite(parsedTotal) ? Math.max(0, Math.round(parsedTotal * 100)) : 0;
  const advanceCents = Number.isFinite(parsedAdvance)
    ? Math.min(totalCents, Math.max(0, Math.round(parsedAdvance * 100)))
    : 0;

  return {
    advanceReceived: advanceCents / 100,
    balance: (totalCents - advanceCents) / 100,
    valid,
  };
}

export function calculateGstOnCashDiscountedTaxable(taxable, cashDiscount, rate) {
  const parsedTaxable = Number(taxable);
  const parsedDiscount = Number(cashDiscount);
  const parsedRate = Number(rate);
  if (![parsedTaxable, parsedDiscount, parsedRate].every(Number.isFinite)) return 0;
  return Math.round(Math.max(0, parsedTaxable - parsedDiscount) * Math.max(0, parsedRate) / 100);
}

export function advancePaymentFields(total, input, {
  paid,
  paymentMode,
  existingOrder = {},
  paidBy = "",
  dueName = "",
  duePhone = "",
  now = Date.now(),
} = {}) {
  const payment = calculateAdvancePayment(total, input);
  if (!payment.valid) return { ...payment, fields: null };

  const wasPaid = existingOrder.paid === true;
  const advanceMode = existingOrder.advanceReceived > 0
    ? existingOrder.payment || paymentMode
    : paymentMode;
  const settledMode = wasPaid
    ? existingOrder.settledPaymentMode || paymentMode
    : paymentMode;
  const advanceAt = existingOrder.advanceAt || now;
  const settledAt = wasPaid ? existingOrder.settledAt || existingOrder.paidAt || now : now;
  const paymentEvents = [];
  if (payment.advanceReceived > 0) {
    paymentEvents.push({
      kind: "advance",
      amount: payment.advanceReceived,
      mode: advanceMode,
      at: advanceAt,
    });
  }
  if (paid && payment.balance > 0) {
    paymentEvents.push({
      kind: "settlement",
      amount: payment.balance,
      mode: settledMode,
      at: settledAt,
    });
  }

  const fields = {
    paid: Boolean(paid),
    paymentStatus: paid ? "paid" : payment.advanceReceived > 0 ? "partial" : "due",
    advanceReceived: payment.advanceReceived,
    amountPaid: paid ? payment.advanceReceived + payment.balance : payment.advanceReceived,
    amountDue: paid ? 0 : payment.balance,
    advanceAt: payment.advanceReceived > 0 ? advanceAt : null,
    paymentEvents,
  };
  if (paid) {
    fields.paidAt = settledAt;
    fields.paidBy = existingOrder.paidBy || paidBy || "Staff";
    fields.settledAmount = payment.balance;
    fields.settledPaymentMode = settledMode;
  } else {
    fields.dueName = dueName || "Walk-in";
    fields.duePhone = duePhone || "WALK-IN";
    fields.dueAt = now;
  }
  return { ...payment, fields };
}

export function outstandingDue(order) {
  const recordedDue = Number(order?.amountDue);
  if (order?.amountDue != null && Number.isFinite(recordedDue)) {
    return Math.max(0, recordedDue);
  }
  const total = Number(order?.finalTotal);
  return Number.isFinite(total) ? Math.max(0, total) : 0;
}

export function collectedAmount(order) {
  if (!order || order.status === "cancelled") return 0;
  const amount = Number(order.paid
    ? order.amountPaid ?? order.finalTotal
    : ["due", "partial"].includes(order.paymentStatus) ? order.amountPaid : 0);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

export function paymentBreakdown(order, range = null) {
  if (Array.isArray(order.paymentEvents)) {
    const events = order.paymentEvents.filter((event) => {
      const at = Number(event.at);
      return Number.isFinite(at)
        && (!range || (at >= range.start && at < range.end));
    });
    if (events.length > 0) {
      const totals = { cash: 0, upi: 0, card: 0, split: 0 };
      events.forEach((event) => {
        const mode = String(event.mode || "").toLowerCase();
        const amount = Number(event.amount);
        if (!Number.isFinite(amount) || amount <= 0) return;
        if (mode === "cash" || mode === "upi" || mode === "card") totals[mode] += amount;
        else totals.split += amount;
      });
      return totals;
    }
    if (range) return { cash: 0, upi: 0, card: 0, split: 0 };
  }

  const parsedTotal = Number(["due", "partial"].includes(order.paymentStatus) && order.amountPaid != null ? order.amountPaid : order.finalTotal);
  const total = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  const mode = String(order.payment || "cash").toLowerCase();

  if (mode === "split") {
    const recordedCash = Number(order.paymentSplit?.cash);
    const recordedOnline = Number(order.paymentSplit?.online);
    const cash = Number.isFinite(recordedCash) ? Math.min(total, Math.max(0, recordedCash)) : 0;
    const online = Number.isFinite(recordedOnline) ? Math.min(total - cash, Math.max(0, recordedOnline)) : 0;
    return { cash, upi: online, card: 0, split: total - cash - online };
  }

  return {
    cash: mode === "cash" ? total : 0,
    upi: mode === "upi" ? total : 0,
    card: mode === "card" ? total : 0,
    split: 0,
  };
}
