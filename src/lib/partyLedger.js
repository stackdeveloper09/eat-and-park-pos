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
}) {
  const nextPartyId = String(partyId || "");
  const nextDue = roundAmount(nonNegativeAmount(dueAmount));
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
  const sameDue = previousPartyId === nextPartyId && previousDue === nextDue;
  if (sameDue) {
    return {
      previousDue: roundAmount(Math.max(0, nextBalance - previousDue)),
      totalDue: roundAmount(nextBalance),
      partyDueLedgerId: liveOrder.partyDueLedgerId || `${orderId}_due`,
    };
  }

  const reversalAmount = previousPartyId && previousDue > 0
    ? roundAmount(Math.min(previousBalance, previousDue))
    : 0;
  const previousAfterReversal = roundAmount(previousBalance - reversalAmount);
  const targetBeforeDue = previousPartyId === nextPartyId ? previousAfterReversal : roundAmount(nextBalance);
  const duplicateInitialDue = !hasPriorDueEntry && initialDueSnap.exists();
  const amountToAdd = duplicateInitialDue ? 0 : nextDue;
  const totalDue = roundAmount(targetBeforeDue + amountToAdd);
  const updatedAt = createdAt;

  if (previousPartyId && previousPartyId !== nextPartyId && reversalAmount > 0) {
    tx.update(partyRefs.get(previousPartyId), {
      dueBalance: previousAfterReversal,
      updatedAt,
      updatedBy: createdBy,
    });
  }
  if (amountToAdd > 0 || (previousPartyId === nextPartyId && reversalAmount > 0)) {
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
      balanceAfter: totalDue,
    }));
  }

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

export function newPartyLedgerEntryId(db) {
  return doc(collection(db, "partyLedger")).id;
}
