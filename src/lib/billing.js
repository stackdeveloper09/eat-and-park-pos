export function roundBillAmount(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function nonNegativeAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

export function calcBillTotals({
  items = [],
  discount = 0,
  gstPct = 0,
  advanceReceived = 0,
  settleDiscount = 0,
  deliveryFee = 0,
}) {
  const subTotal = roundBillAmount(items.reduce((sum, item) => (
    sum + nonNegativeAmount(item?.price) * nonNegativeAmount(item?.qty)
  ), 0));
  const safeDiscount = Math.min(subTotal, roundBillAmount(nonNegativeAmount(discount)));
  const taxable = roundBillAmount(Math.max(0, subTotal - safeDiscount));
  const rate = nonNegativeAmount(gstPct);
  const cgst = roundBillAmount(taxable * (rate / 2) / 100);
  const sgst = roundBillAmount(taxable * (rate / 2) / 100);
  const beforeSettle = roundBillAmount(taxable + cgst + sgst + nonNegativeAmount(deliveryFee));
  const safeSettleDiscount = Math.min(beforeSettle, roundBillAmount(nonNegativeAmount(settleDiscount)));
  const total = roundBillAmount(Math.max(0, beforeSettle - safeSettleDiscount));
  const advance = roundBillAmount(Math.min(total, nonNegativeAmount(advanceReceived)));
  const balance = roundBillAmount(Math.max(0, total - advance));

  return { subTotal, discount: safeDiscount, taxable, cgst, sgst, total, advance, balance, settleDiscount: safeSettleDiscount };
}

export function splitPayment(total, cash) {
  const parsedTotal = Number(total);
  const amountDue = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  const parsedCash = Number(cash);
  const cashAmount = Number.isFinite(parsedCash) ? Math.min(amountDue, Math.max(0, parsedCash)) : 0;

  return { cash: cashAmount, online: amountDue - cashAmount };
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
  const isPartyDue = Boolean(order.partyId)
    && (order.settledFromDue || order.dueAmount != null
      || order.paymentStatus === "due" || order.paymentStatus === "partial");
  if (isPartyDue) {
    if (Array.isArray(order.partyPaymentEvents)) {
      return Math.max(0, order.partyPaymentEvents.reduce((sum, event) => sum + (Number(event.amount) || 0), 0));
    }
    return Math.max(0, Number(order.amountPaid ?? order.advanceReceived) || 0);
  }
  const hasPartialPayment = order.paymentStatus === "due" || order.paymentStatus === "partial";
  const amount = Number(order.paid ? order.finalTotal : hasPartialPayment ? order.amountPaid : 0);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

export function partyCreditSalesMovement(entry) {
  const amount = Number(entry?.amount) || 0;
  if (entry?.type === "due") return amount;
  if (entry?.type === "reversal" && !entry.mode) return -amount;
  if (entry?.type === "payment" && entry.note === "Payment received with bill") return -amount;
  if (entry?.type === "reversal" && entry.note?.startsWith("Bill payment reversal ")) return amount;
  return 0;
}

export function partyLedgerTenderMovement(entry) {
  const amount = Number(entry?.amount) || 0;
  if (entry?.type === "payment" && entry.note !== "Payment received with bill") return amount;
  if (entry?.type === "reversal" && entry.note?.startsWith("Bill payment reversal ")) return 0;
  if (entry?.type === "reversal" && entry.mode) return -amount;
  return 0;
}

export function paymentBreakdown(order) {
  const isPartyDue = Boolean(order?.partyId)
    && (order.settledFromDue || order.dueAmount != null
      || order.paymentStatus === "due" || order.paymentStatus === "partial");
  if (isPartyDue && Array.isArray(order.partyPaymentEvents)) {
    return order.partyPaymentEvents.reduce((totals, event) => {
      const mode = String(event.mode || "").toLowerCase();
      const key = mode === "upi" ? "upi" : mode === "card" ? "card" : mode === "cash" ? "cash" : "split";
      totals[key] += Number(event.amount) || 0;
      return totals;
    }, { cash: 0, upi: 0, card: 0, split: 0 });
  }
  const hasPartialPayment = order.paymentStatus === "due" || order.paymentStatus === "partial";
  const parsedTotal = Number(hasPartialPayment && order.amountPaid != null ? order.amountPaid : order.finalTotal);
  const total = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal) : 0;
  const mode = String(hasPartialPayment ? order.duePaymentMode || order.payment || "cash" : order.payment || "cash").toLowerCase();
  const recordedTenders = hasPartialPayment || order.settledFromDue
    ? order.duePaymentSplit
    : order.paymentSplit;

  if (Number(order.settleDiscount) > 0 && mode === "cash" && order.cashReceived != null) {
    const recordedCash = Number(order.cashReceived);
    if (Number.isFinite(recordedCash)) {
      if (recordedTenders) {
        const tenderCash = Number(recordedTenders.cash);
        const tenderOnline = Number(recordedTenders.online);
        const tenderCard = Number(recordedTenders.card);
        const cash = Number.isFinite(tenderCash) ? Math.min(total, Math.max(0, tenderCash)) : Math.min(total, Math.max(0, recordedCash));
        const online = Number.isFinite(tenderOnline) ? Math.min(total - cash, Math.max(0, tenderOnline)) : 0;
        const card = Number.isFinite(tenderCard) ? Math.min(total - cash - online, Math.max(0, tenderCard)) : 0;
        return { cash, upi: online, card, split: total - cash - online - card };
      }
      return { cash: Math.min(total, Math.max(0, recordedCash)), upi: 0, card: 0, split: 0 };
    }
  }

  if ((hasPartialPayment || order.settledFromDue) && recordedTenders) {
    const recordedCash = Number(recordedTenders.cash);
    const recordedOnline = Number(recordedTenders.online);
    const recordedCard = Number(recordedTenders.card);
    const cash = Number.isFinite(recordedCash) ? Math.min(total, Math.max(0, recordedCash)) : 0;
    const online = Number.isFinite(recordedOnline) ? Math.min(total - cash, Math.max(0, recordedOnline)) : 0;
    const card = Number.isFinite(recordedCard) ? Math.min(total - cash - online, Math.max(0, recordedCard)) : 0;
    return { cash, upi: online, card, split: total - cash - online - card };
  }

  if (mode === "split") {
    const recordedCash = Number(recordedTenders?.cash);
    const recordedOnline = Number(recordedTenders?.online);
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

// Collected-only tender breakdown that ignores unpaid open/due orders and avoids
// double-counting party due settlements already recorded in partyLedger.
export function orderCollectedBreakdown(order) {
  if (!order || order.status === "cancelled") {
    return { cash: 0, upi: 0, card: 0, split: 0 };
  }
  const isPartyDue = Boolean(order.partyId)
    && (order.settledFromDue || order.dueAmount != null
      || order.paymentStatus === "due" || order.paymentStatus === "partial");
  if (isPartyDue) {
    if (Array.isArray(order.partyPaymentEvents)) {
      return paymentBreakdown(order);
    }
    const initialPaid = Math.max(0, Number(order.amountPaid ?? order.advanceReceived) || 0);
    if (initialPaid <= 0) return { cash: 0, upi: 0, card: 0, split: 0 };
    const split = order.paymentSplit;
    if (split && (Number(split.cash) > 0 || Number(split.online) > 0 || Number(split.card) > 0)) {
      const cash = Math.min(initialPaid, Math.max(0, Number(split.cash) || 0));
      const upi = Math.min(initialPaid - cash, Math.max(0, Number(split.online) || 0));
      const card = Math.min(initialPaid - cash - upi, Math.max(0, Number(split.card) || 0));
      return { cash, upi, card, split: Math.max(0, initialPaid - cash - upi - card) };
    }
    const mode = String(order.duePaymentMode || order.payment || "cash").toLowerCase();
    return {
      cash: mode === "cash" ? initialPaid : 0,
      upi: mode === "upi" ? initialPaid : 0,
      card: mode === "card" ? initialPaid : 0,
      split: mode === "split" ? initialPaid : 0,
    };
  }
  if (collectedAmount(order) <= 0) {
    return { cash: 0, upi: 0, card: 0, split: 0 };
  }
  return paymentBreakdown(order);
}
