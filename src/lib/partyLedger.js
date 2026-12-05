import { collection, doc, runTransaction } from "firebase/firestore";

const roundAmount = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const nonNegativeAmount = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

export function calculatePartyDue(balance, paidNow) {
  const safeBalance = roundAmount(nonNegativeAmount(balance));
  const paid = Number(paidNow);
  if (!Number.isFinite(paid) || paid < 0 || paid > safeBalance) {
    throw new Error("Paid now bill balance se zyada ya invalid hai.");
  }
  const safePaid = roundAmount(paid);
  return { paidNow: safePaid, dueAmount: roundAmount(Math.max(0, safeBalance - safePaid)) };
}

function ledgerEntry({ partyId, type, amount, orderId, billNo, note, mode, createdAt, createdBy, balanceAfter }) {
  return {
    partyId,
    type,
    amount,
    ...(orderId ? { orderId } : {}),
    ...(billNo ? { billNo } : {}),
    ...(note ? { note } : {}),
    ...(mode ? { mode } : {}),
    createdAt,
    createdBy,
    balanceAfter,
  };
}

export async function applyPartyDueInTransaction(tx, {
  db,
  liveOrder,
  orderId,
  partyId,
  dueAmount,
  billNo,
  createdBy,
  createdAt,
  reversalEntryId,
  dueEntryId,
  payments = [],
}) {
  const nextPartyId = String(partyId || "");
  const nextDue = roundAmount(nonNegativeAmount(dueAmount));
  const paymentEntries = payments.map((payment) => ({
    amount: Number(payment.amount),
    mode: String(payment.mode || "").toLowerCase(),
  }));
  if (paymentEntries.some((payment) => !Number.isFinite(payment.amount) || payment.amount < 0)) {
    throw new Error("Payment amount invalid hai.");
  }
  paymentEntries.forEach(payment => { payment.amount = roundAmount(payment.amount); });
  const positivePayments = paymentEntries.filter(payment => payment.amount > 0);
  if (positivePayments.some((payment) => !["cash", "upi", "card"].includes(payment.mode))) {
    throw new Error("Payment mode chuno.");
  }
  const paymentTotal = roundAmount(positivePayments.reduce((sum, payment) => sum + payment.amount, 0));
  const grossDue = roundAmount(nextDue + paymentTotal);
  if (!nextPartyId) throw new Error("Due save karne ke liye party chuno.");

  const previousPartyId = String(liveOrder.partyId || "");
  const previousDue = roundAmount(nonNegativeAmount(liveOrder.dueAmount));
  const partyIds = [...new Set([previousPartyId, nextPartyId].filter(Boolean))];
  const partyRefs = new Map(partyIds.map((id) => [id, doc(db, "parties", id)]));
  const [partySnaps, initialDueSnap] = await Promise.all([
    Promise.all([...partyRefs.values()].map((partyRef) => tx.get(partyRef))),
    tx.get(doc(db, "partyLedger", `${orderId}_due`)),
  ]);
  const partyData = new Map(partyIds.map((id, index) => [id, partySnaps[index].exists() ? partySnaps[index].data() : null]));
  if (previousPartyId && previousDue > 0 && !partyData.get(previousPartyId)) {
    throw new Error("Purani party maujood nahi hai; due update nahi hua.");
  }
  if (!partyData.get(nextPartyId)) throw new Error("Party maujood nahi hai; due save nahi hua.");

  const previousBalance = nonNegativeAmount(partyData.get(previousPartyId)?.dueBalance);
  const nextBalance = nonNegativeAmount(partyData.get(nextPartyId)?.dueBalance);
  const hasPriorDueEntry = Boolean(liveOrder.partyDueLedgerId) || initialDueSnap.exists();
  const sameLedgerDue = previousPartyId === nextPartyId && previousDue === grossDue;
  if (sameLedgerDue && paymentTotal === 0) {
    return {
      previousDue: roundAmount(Math.max(0, nextBalance - previousDue)),
      totalDue: roundAmount(nextBalance),
      partyDueLedgerId: liveOrder.partyDueLedgerId || `${orderId}_due`,
    };
  }

  const reversalAmount = !sameLedgerDue && previousPartyId && previousDue > 0
    ? roundAmount(Math.min(previousBalance, previousDue))
    : 0;
  const previousAfterReversal = roundAmount(previousBalance - reversalAmount);
  const targetBeforeDue = previousPartyId === nextPartyId ? previousAfterReversal : roundAmount(nextBalance);
  const duplicateInitialDue = !hasPriorDueEntry && initialDueSnap.exists();
  const amountToAdd = sameLedgerDue || duplicateInitialDue ? 0 : grossDue;
  const totalBeforePayment = roundAmount(targetBeforeDue + amountToAdd);
  if (paymentTotal > totalBeforePayment) throw new Error("Payment party ke due balance se zyada hai.");
  const totalDue = roundAmount(totalBeforePayment - paymentTotal);
  const updatedAt = createdAt;

  if (previousPartyId && previousPartyId !== nextPartyId && reversalAmount > 0) {
    tx.update(partyRefs.get(previousPartyId), {
      dueBalance: previousAfterReversal,
      updatedAt,
      updatedBy: createdBy,
    });
  }
  if (amountToAdd > 0 || (previousPartyId === nextPartyId && reversalAmount > 0) || paymentTotal > 0) {
    tx.update(partyRefs.get(nextPartyId), {
      dueBalance: totalDue,
      updatedAt,
      updatedBy: createdBy,
    });
  }
  if (reversalAmount > 0) {
    tx.set(doc(db, "partyLedger", reversalEntryId), ledgerEntry({
      partyId: previousPartyId,
      type: "reversal",
      amount: reversalAmount,
      orderId,
      billNo,
      note: "Bill due adjusted",
      createdAt,
      createdBy,
      balanceAfter: previousPartyId === nextPartyId ? targetBeforeDue : previousAfterReversal,
    }));
  }

  let partyDueLedgerId = liveOrder.partyDueLedgerId || `${orderId}_due`;
  if (amountToAdd > 0) {
    partyDueLedgerId = hasPriorDueEntry ? dueEntryId : `${orderId}_due`;
    tx.set(doc(db, "partyLedger", partyDueLedgerId), ledgerEntry({
      partyId: nextPartyId,
      type: "due",
      amount: amountToAdd,
      orderId,
      billNo,
      createdAt,
      createdBy,
      balanceAfter: totalBeforePayment,
    }));
  }
  let paymentBalance = totalBeforePayment;
  positivePayments.forEach((payment) => {
    paymentBalance = roundAmount(Math.max(0, paymentBalance - payment.amount));
    tx.set(doc(collection(db, "partyLedger")), ledgerEntry({
      partyId: nextPartyId,
      type: "payment",
      amount: payment.amount,
      orderId,
      billNo,
      note: "Payment received with bill",
      mode: payment.mode,
      createdAt,
      createdBy,
      balanceAfter: paymentBalance,
    }));
  });

  return {
    previousDue: targetBeforeDue,
    totalDue,
    partyDueLedgerId,
  };
}

export async function reversePartyOrderDueInTransaction(tx, {
  db,
  order,
  orderId,
  billNo,
  createdBy,
  createdAt,
  reversalEntryId,
}) {
  const partyId = String(order.partyId || "");
  const orderDue = roundAmount(nonNegativeAmount(order.dueAmount));
  if (!partyId || orderDue <= 0) return { reversed: 0, balanceAfter: null };

  const partyRef = doc(db, "parties", partyId);
  const partySnap = await tx.get(partyRef);
  if (!partySnap.exists()) throw new Error("Party maujood nahi hai; order cancel nahi hua.");
  const balance = nonNegativeAmount(partySnap.data().dueBalance);
  const reversed = roundAmount(Math.min(balance, orderDue));
  const balanceAfter = roundAmount(balance - reversed);
  if (reversed > 0) {
    tx.update(partyRef, { dueBalance: balanceAfter, updatedAt: createdAt, updatedBy: createdBy });
    tx.set(doc(db, "partyLedger", reversalEntryId), ledgerEntry({
      partyId,
      type: "reversal",
      amount: reversed,
      orderId,
      billNo,
      note: "Bill cancelled",
      createdAt,
      createdBy,
      balanceAfter,
    }));
  }
  return { reversed, balanceAfter };
}

export async function createPartyOpeningBalanceEntryInTransaction(tx, {
  db,
  partyId,
  billsDue,
  createdBy,
  createdAt,
}) {
  const partyRef = doc(db, "parties", partyId);
  const entryRef = doc(db, "partyLedger", `${partyId}_opening_balance`);
  const [partySnap, entrySnap] = await Promise.all([tx.get(partyRef), tx.get(entryRef)]);
  if (!partySnap.exists()) throw new Error("Party maujood nahi hai.");
  if (entrySnap.exists()) {
    return { created: false, duplicate: true, balanceAfter: nonNegativeAmount(partySnap.data().dueBalance) };
  }

  const balance = roundAmount(nonNegativeAmount(partySnap.data().dueBalance));
  const billDueTotal = roundAmount(nonNegativeAmount(billsDue));
  const adjustment = roundAmount(balance - billDueTotal);
  if (adjustment === 0) return { created: false, duplicate: false, balanceAfter: balance };

  tx.set(entryRef, ledgerEntry({
    partyId,
    type: "adjust",
    amount: adjustment,
    note: "Opening balance (purana due)",
    createdAt,
    createdBy,
    balanceAfter: balance,
  }));
  return { created: true, duplicate: false, adjustment, balanceAfter: balance };
}

export async function receivePartyPayment(db, {
  partyId,
  amount,
  mode,
  note,
  createdBy,
  createdAt,
  ledgerEntryId,
}) {
  const paymentAmount = roundAmount(Number(amount));
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    throw new Error("Payment amount 0 se zyada hona chahiye.");
  }
  if (!["cash", "upi", "card"].includes(mode)) throw new Error("Payment mode chuno.");

  return runTransaction(db, async (tx) => {
    const partyRef = doc(db, "parties", partyId);
    const ledgerRef = doc(db, "partyLedger", ledgerEntryId);
    const [partySnap, ledgerSnap] = await Promise.all([tx.get(partyRef), tx.get(ledgerRef)]);
    if (!partySnap.exists()) throw new Error("Party maujood nahi hai.");
    if (ledgerSnap.exists()) return { balanceAfter: nonNegativeAmount(ledgerSnap.data().balanceAfter), duplicate: true };

    const balance = nonNegativeAmount(partySnap.data().dueBalance);
    if (paymentAmount > balance) throw new Error("Payment party ke due balance se zyada nahi ho sakta.");
    const balanceAfter = roundAmount(balance - paymentAmount);
    tx.update(partyRef, { dueBalance: balanceAfter, updatedAt: createdAt, updatedBy: createdBy });
    tx.set(ledgerRef, ledgerEntry({
      partyId,
      type: "payment",
      amount: paymentAmount,
      note: String(note || "").trim(),
      mode,
      createdAt,
      createdBy,
      balanceAfter,
    }));
    return { balanceAfter, duplicate: false };
  });
}

export async function collectPartyDuePaymentInTransaction(tx, {
  db,
  partyId,
  amount,
  mode,
  note,
  createdBy,
  createdAt,
  billIds,
}) {
  const paymentAmount = roundAmount(Number(amount));
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    throw new Error("Payment amount 0 se zyada hona chahiye.");
  }
  if (!["cash", "upi", "card"].includes(mode)) throw new Error("Payment mode chuno.");
  const uniqueBillIds = [...new Set((billIds || []).filter(Boolean))];
  if (!uniqueBillIds.length) throw new Error("Party ke liye koi due bill nahi mila.");

  const partyRef = doc(db, "parties", partyId);
  const billRefs = uniqueBillIds.map((id) => doc(db, "orders", id));
  const [partySnap, ...billSnaps] = await Promise.all([
    tx.get(partyRef),
    ...billRefs.map((ref) => tx.get(ref)),
  ]);
  if (!partySnap.exists()) throw new Error("Party maujood nahi hai.");
  const partyBalance = roundAmount(nonNegativeAmount(partySnap.data().dueBalance));
  if (paymentAmount > partyBalance) throw new Error("Payment party ke due balance se zyada nahi ho sakta.");

  const billRows = billSnaps
    .map((snap, index) => snap.exists() ? { id: uniqueBillIds[index], ref: billRefs[index], order: snap.data() } : null)
    .filter(Boolean)
    .filter(({ order }) => order.status !== "cancelled" && !order.paid
      && (order.paymentStatus === "due" || order.paymentStatus === "partial"))
    .sort((a, b) => Number(a.order.dueAt || a.order.createdAt || 0) - Number(b.order.dueAt || b.order.createdAt || 0));
  const billDueTotal = roundAmount(billRows.reduce((sum, { order }) => (
    sum + nonNegativeAmount(order.amountDue ?? order.dueAmount)
  ), 0));
  if (paymentAmount > billDueTotal) {
    throw new Error("Bills ka due party balance se match nahi karta. Party details refresh karke dobara try karein.");
  }

  let remaining = paymentAmount;
  let balanceAfter = partyBalance;
  const allocations = [];
  for (const row of billRows) {
    if (remaining <= 0) break;
    const billDue = roundAmount(nonNegativeAmount(row.order.amountDue ?? row.order.dueAmount));
    if (billDue <= 0) continue;
    const allocated = roundAmount(Math.min(remaining, billDue));
    remaining = roundAmount(remaining - allocated);
    balanceAfter = roundAmount(Math.max(0, balanceAfter - allocated));
    allocations.push({ ...row, amount: allocated, balanceAfter });
  }
  if (remaining > 0) throw new Error("Payment ko bills me poora adjust nahi kar paaye. Refresh karke dobara try karein.");

  const updatedAt = createdAt;
  tx.update(partyRef, {
    dueBalance: roundAmount(Math.max(0, partyBalance - paymentAmount)),
    updatedAt,
    updatedBy: createdBy,
  });
  allocations.forEach(({ id, ref, order, amount: allocated, balanceAfter: ledgerBalance }) => {
    const nextDue = roundAmount(Math.max(0, nonNegativeAmount(order.amountDue ?? order.dueAmount) - allocated));
    const previousTenders = order.duePaymentSplit || order.paymentSplit || {
      cash: String(order.duePaymentMode || order.payment || "").toLowerCase() === "cash" ? Number(order.amountPaid) || 0 : 0,
      online: String(order.duePaymentMode || order.payment || "").toLowerCase() === "upi" ? Number(order.amountPaid) || 0 : 0,
      card: String(order.duePaymentMode || order.payment || "").toLowerCase() === "card" ? Number(order.amountPaid) || 0 : 0,
    };
    const duePaymentSplit = {
      cash: (Number(previousTenders.cash) || 0) + (mode === "cash" ? allocated : 0),
      online: (Number(previousTenders.online) || 0) + (mode === "upi" ? allocated : 0),
      card: (Number(previousTenders.card) || 0) + (mode === "card" ? allocated : 0),
    };
    const settledTotal = roundAmount(nonNegativeAmount(order.settlementAmount) + allocated);
    tx.update(ref, {
      partyId,
      partyName: partySnap.data().name || "",
      amountDue: nextDue,
      dueAmount: nextDue,
      paymentStatus: nextDue === 0 ? "paid"
        : (Number(order.amountPaid) > 0 || settledTotal > 0 ? "partial" : "due"),
      paid: nextDue === 0,
      ...(nextDue === 0 ? { paidAt: createdAt, paidBy: createdBy } : {}),
      settlementAmount: settledTotal,
      settlementPaymentMode: mode,
      duePaymentSplit,
      settledFromDue: true,
    });
    const ledgerRef = doc(collection(db, "partyLedger"));
    tx.set(ledgerRef, ledgerEntry({
      partyId,
      type: "payment",
      amount: allocated,
      orderId: id,
      billNo: order.billNo || id.slice(1, 9).toUpperCase(),
      note: String(note || "").trim(),
      mode,
      createdAt,
      createdBy,
      balanceAfter: ledgerBalance,
    }));
  });

  return {
    paid: paymentAmount,
    balanceAfter: roundAmount(Math.max(0, partyBalance - paymentAmount)),
    allocations: allocations.map(({ id, amount }) => ({ orderId: id, amount })),
  };
}

export async function reversePartyPaymentInTransaction(tx, {
  db,
  paymentEntryId,
  reason,
  createdBy,
  createdAt,
}) {
  const reversalNote = String(reason || "").trim();
  if (!reversalNote) throw new Error("Payment reverse karne ka reason zaroori hai.");
  const paymentRef = doc(db, "partyLedger", paymentEntryId);
  const reversalRef = doc(db, "partyLedger", `${paymentEntryId}_reversal`);
  const [paymentSnap, reversalSnap] = await Promise.all([
    tx.get(paymentRef),
    tx.get(reversalRef),
  ]);
  if (!paymentSnap.exists() || paymentSnap.data().type !== "payment") {
    throw new Error("Original payment entry nahi mili.");
  }
  if (reversalSnap.exists()) return { duplicate: true };

  const payment = paymentSnap.data();
  const amount = roundAmount(nonNegativeAmount(payment.amount));
  const partyRef = doc(db, "parties", payment.partyId);
  const orderRef = payment.orderId ? doc(db, "orders", payment.orderId) : null;
  const [partySnap, orderSnap] = await Promise.all([
    tx.get(partyRef),
    orderRef ? tx.get(orderRef) : Promise.resolve(null),
  ]);
  if (!partySnap.exists()) throw new Error("Party maujood nahi hai.");
  if (orderRef && !orderSnap?.exists()) throw new Error("Original bill nahi mila; payment reverse nahi hua.");

  const partyBalance = roundAmount(nonNegativeAmount(partySnap.data().dueBalance));
  const balanceAfter = roundAmount(partyBalance + amount);
  tx.update(partyRef, {
    dueBalance: balanceAfter,
    updatedAt: createdAt,
    updatedBy: createdBy,
  });
  if (orderRef && orderSnap) {
    const order = orderSnap.data();
    const nextDue = roundAmount(nonNegativeAmount(order.amountDue ?? order.dueAmount) + amount);
    const settledAmount = roundAmount(Math.max(0, nonNegativeAmount(order.settlementAmount) - amount));
    const tenders = order.duePaymentSplit || {};
    const mode = payment.mode;
    const duePaymentSplit = {
      cash: roundAmount(Math.max(0, (Number(tenders.cash) || 0) - (mode === "cash" ? amount : 0))),
      online: roundAmount(Math.max(0, (Number(tenders.online) || 0) - (mode === "upi" ? amount : 0))),
      card: roundAmount(Math.max(0, (Number(tenders.card) || 0) - (mode === "card" ? amount : 0))),
    };
    tx.update(orderRef, {
      amountDue: nextDue,
      dueAmount: nextDue,
      paymentStatus: Number(order.amountPaid) > 0 || settledAmount > 0 ? "partial" : "due",
      paid: false,
      paidAt: null,
      paidBy: null,
      settlementAmount: settledAmount,
      duePaymentSplit,
      settledFromDue: true,
      ...(payment.note === "Payment received with bill" ? {
        partyPaymentEvents: [
          ...(Array.isArray(order.partyPaymentEvents) ? order.partyPaymentEvents : []),
          { amount: -amount, mode, createdAt },
        ],
      } : {}),
    });
  }
  tx.set(reversalRef, ledgerEntry({
    partyId: payment.partyId,
    type: "reversal",
    amount,
    ...(payment.orderId ? { orderId: payment.orderId } : {}),
    ...(payment.billNo ? { billNo: payment.billNo } : {}),
    note: `${payment.note === "Payment received with bill" ? "Bill payment reversal" : "Payment reversal"} ${paymentEntryId}: ${reversalNote}`,
    ...(payment.mode ? { mode: payment.mode } : {}),
    createdAt,
    createdBy,
    balanceAfter,
  }));
  return { duplicate: false, amount, balanceAfter, partyId: payment.partyId };
}

export function newPartyLedgerEntryId(db) {
  return doc(collection(db, "partyLedger")).id;
}
